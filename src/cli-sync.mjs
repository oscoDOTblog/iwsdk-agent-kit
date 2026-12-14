// Synchronous IWSDK CLI calls without a process per call. Import from 'iwsdk-agent-kit/cli-sync'.
//
// Smokes are synchronous scripts, and each `execFileSync('./node_modules/.bin/iwsdk', ...)` used to start a new Node
// process and load the whole CLI bundle (about 0.3-0.5 s) before the command itself ran. This module keeps one worker
// thread with the CLI loaded (`runCli` from `@iwsdk/cli`, the same entry point the binary runs) and blocks on it with
// `Atomics.wait`, so callers stay synchronous and get exactly the CLI's JSON envelope.
//
//   iwsdkSync(args, options)  drop-in for execFileSync('./node_modules/.bin/iwsdk', args, options): returns stdout,
//                             throws (with .status, .stdout, .stderr) on a non-zero exit.
//   iwsdkBatch(argsList)      runs several commands concurrently in the worker; returns [{ status, stdout, stderr }].
//
// IWSDK_CLI_SPAWN=1 falls back to one process per call (for A/B timing or a suspected worker problem). Calls that pass
// their own `env` always spawn: the worker shares this process's environment. IWSDK_CLI_BIN overrides the binary for
// spawned calls and IWSDK_CLI_MODULE the module the worker loads (tests use a stand-in exporting `runCli`).
import { execFileSync } from 'node:child_process';
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';

const BIN = process.env.IWSDK_CLI_BIN || './node_modules/.bin/iwsdk';
const SPAWN = process.env.IWSDK_CLI_SPAWN === '1';
const DEFAULT_TIMEOUT_MS = 90000;
let worker = null; let port = null; let signal = null; let sequence = 0;

function start() {
  const channel = new MessageChannel();
  signal = new Int32Array(new SharedArrayBuffer(4));
  worker = new Worker(new URL('./cli-sync-worker.mjs', import.meta.url), { workerData: { port: channel.port2, signal }, transferList: [channel.port2] });
  // Never keep the smoke alive for the worker's sake; an error ends this worker and the next call starts another.
  worker.unref(); worker.on('error', () => { worker = null; });
  port = channel.port1; port.unref();
}
function stop() { worker?.terminate(); worker = null; port = null; }

/** Send one request to the worker and block until it answers. */
function request(payload, timeoutMs) {
  if (!worker) start();
  const id = ++sequence;
  Atomics.store(signal, 0, 0);
  port.postMessage({ id, ...payload });
  if (Atomics.wait(signal, 0, 0, timeoutMs) === 'timed-out') { stop(); throw Object.assign(new Error(`iwsdk ${payload.argv?.slice(0, 2).join(' ') ?? 'batch'} timed out after ${timeoutMs} ms`), { code: 'ETIMEDOUT' }); }
  const reply = receiveMessageOnPort(port)?.message;
  if (!reply || reply.id !== id) { stop(); throw new Error('iwsdk worker answered out of order'); }
  if (reply.crash) { stop(); throw new Error(`iwsdk worker failed: ${reply.crash}`); }
  return reply;
}
const failure = (argv, r) => Object.assign(new Error(`Command failed: ${BIN} ${argv.join(' ')}\n${r.stderr || r.stdout}`), r);

export function iwsdkSync(argv, options = {}) {
  if (SPAWN || options.env) return execFileSync(BIN, argv, { encoding: 'utf8', maxBuffer: 8e6, timeout: DEFAULT_TIMEOUT_MS, ...options });
  const reply = request({ argv }, options.timeout ?? DEFAULT_TIMEOUT_MS);
  if (reply.status !== 0) throw failure(argv, reply);
  return reply.stdout;
}

/** spawnSync-shaped result ({ status, stdout, stderr }) that never throws on a non-zero exit. */
export function iwsdkRun(argv, options = {}) {
  if (SPAWN || options.env) {
    try { return { status: 0, stdout: execFileSync(BIN, argv, { encoding: 'utf8', maxBuffer: 8e6, timeout: DEFAULT_TIMEOUT_MS, ...options }), stderr: '' }; }
    catch (error) { return { status: error.status ?? 1, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? error.message) }; }
  }
  const { status, stdout, stderr } = request({ argv }, options.timeout ?? DEFAULT_TIMEOUT_MS);
  return { status, stdout, stderr };
}

/** Several independent commands at once (reads, finds); the order of results matches `argvList`. */
export function iwsdkBatch(argvList, options = {}) {
  if (SPAWN) return argvList.map(argv => iwsdkRun(argv, options));
  return request({ batch: argvList }, options.timeout ?? DEFAULT_TIMEOUT_MS).results;
}
