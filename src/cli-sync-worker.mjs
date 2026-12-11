// Worker half of cli-sync.mjs: runs IWSDK CLI commands in-process with `runCli` and hands each result back through the
// message port, then wakes the blocked caller.
import { Writable } from 'node:stream';
import { workerData } from 'node:worker_threads';

const { port, signal } = workerData;
const { runCli } = await import(process.env.IWSDK_CLI_MODULE || '@iwsdk/cli');
const sink = () => { let text = ''; return { stream: new Writable({ write(chunk, _encoding, done) { text += chunk; done(); } }), text: () => text }; };

async function run(argv) {
  const out = sink(); const err = sink();
  try {
    const code = await runCli(argv, { stdout: out.stream, stderr: err.stream, cwd: process.cwd() });
    return { status: typeof code === 'number' ? code : 0, stdout: out.text(), stderr: err.text() };
  } catch (error) {
    return { status: 1, stdout: out.text(), stderr: `${err.text()}${error?.stack ?? error}` };
  }
}

port.on('message', async ({ id, argv, batch }) => {
  let reply;
  try { reply = batch ? { id, results: await Promise.all(batch.map(run)) } : { id, ...(await run(argv)) }; }
  catch (error) { reply = { id, crash: String(error?.stack ?? error) }; }
  port.postMessage(reply);
  Atomics.store(signal, 0, 1); Atomics.notify(signal, 0);
});
