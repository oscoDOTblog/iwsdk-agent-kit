// Runs the kit against a real IWSDK app and a real browser. Not part of `npm test`: it needs an app with the packed kit
// installed, a Git commit and Playwright's Chromium. CI does this for IWSDK's `latest` and `next` releases.
//
//   node tests/live/check.mjs /path/to/app
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const app = resolve(process.argv[2] ?? '.');
const env = { ...process.env, IWSDK_RUNTIME_SCOPE: 'workspace' };
const kit = (...args) => {
  const r = spawnSync('npx', ['--no-install', 'iwsdk-agent-kit', ...args], { cwd: app, env, encoding: 'utf8', timeout: 300000, maxBuffer: 64e6 });
  return { ...r, text: `${r.stdout}\n${r.stderr}` };
};
const tail = r => `exit ${r.status}\n${r.text.slice(-3000)}`;
const failures = [];
async function check(name, run) {
  const started = Date.now();
  try {
    const note = await run();
    console.log(`ok   ${name}${note ? ': ' + note : ''} (${Math.round((Date.now() - started) / 1000)} s)`);
    return true;
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}\n${error.message}\n`);
    return false;
  }
}

/** Start an MCP server the way a coding tool does and count its tools. */
function countTools({ command, args, cwd }) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const stop = setTimeout(() => { child.kill(); reject(Error('no answer in 60 s')); }, 60000);
    const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    let text = '';
    child.once('error', reject);
    child.once('exit', code => { clearTimeout(stop); reject(Error('server exited with ' + code)); });
    child.stdout.on('data', chunk => {
      text += chunk;
      for (let end; (end = text.indexOf('\n')) >= 0; text = text.slice(end + 1)) {
        let message; try { message = JSON.parse(text.slice(0, end)); } catch { continue; }
        if (message.id === 1) { send({ method: 'notifications/initialized' }); send({ id: 2, method: 'tools/list' }); }
        if (message.id === 2) { clearTimeout(stop); done(message.result.tools.length); child.kill(); }
      }
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'iwsdk-agent-kit', version: '1' } } });
  });
}

console.log('IWSDK ' + JSON.parse(readFileSync(join(app, 'node_modules/@iwsdk/core/package.json'), 'utf8')).version);
await check('init reports no conflicts', () => { const r = kit('init', '--json'); assert.equal(r.status, 0, tail(r)); });
await check('doctor reads the project', () => {
  const info = JSON.parse(kit('doctor', '--json').stdout);
  assert.equal(info.antigravity.mcp, 'ok');
  assert.equal(typeof info.manifest, 'object');
  return info.warnings.join(' ') || 'no warnings';
});
const servers = JSON.parse(readFileSync(join(app, '.agents/mcp_config.json'), 'utf8')).mcpServers;
for (const name of ['iwsdk-runtime', 'iwsdk-reference']) {
  await check(`Antigravity's ${name} server answers`, async () => {
    const tools = await countTools(servers[name]);
    assert.ok(tools > 0);
    return tools + ' tools';
  });
}
await check('patch-gpu still finds the line it changes', () => {
  const r = kit('runtime', 'patch-gpu');
  assert.match(r.stdout, process.platform === 'linux' ? /now uses ANGLE gl-egl|already applied/ : /Linux only/, tail(r));
});
try {
  await check('dev up starts a server and a browser', async () => {
    const up = kit('runtime', 'dev', 'up');
    assert.equal(up.status, 0, tail(up));
    let status;
    for (const end = Date.now() + 180000; Date.now() < end; await sleep(2000)) {
      status = kit('runtime', 'dev', 'status');
      if (/"browserCommandReady":\s*true/.test(status.stdout)) return;
    }
    throw Error('browserCommandReady never became true\n' + tail(status));
  });
  await check('gpu names the renderer', () => {
    // CI has no GPU, so the right answer there is to refuse the software renderer by name.
    const r = kit('runtime', 'gpu');
    if (r.status === 0) return JSON.parse(r.stdout).renderer;
    assert.match(r.stderr, /software renderer detected.*renderer/, tail(r));
    return 'software renderer refused';
  });
  await check('a guarded smoke drives the app through cli-sync', () => {
    mkdirSync(join(app, 'scripts'), { recursive: true });
    writeFileSync(join(app, 'scripts/kit-live-smoke.mjs'), `
import { assertRuntimeLease } from 'iwsdk-agent-kit/runtime-guard';
import { iwsdkSync, iwsdkBatch } from 'iwsdk-agent-kit/cli-sync';
assertRuntimeLease();
if (JSON.parse(iwsdkSync(['xr', 'status'])).ok !== true) throw Error('xr status failed');
const [a, b] = iwsdkBatch([['ecs', 'systems'], ['xr', 'status']]);
if (a.status || b.status) throw Error(JSON.stringify([a, b]).slice(0, 2000));
console.log('smoke passed');
`);
    const r = kit('runtime', 'run', '--require-server', '--gpu-check', '--', process.execPath, 'scripts/kit-live-smoke.mjs');
    assert.equal(r.status, 0, tail(r));
    assert.match(r.stdout, /smoke passed/);
  });
  await check('perf daily records a sample', () => {
    const r = kit('perf', 'daily', '--profile', 'ci', '--scenario', 'idle', '--build', 'dev');
    assert.equal(r.status, 0, tail(r));
    const report = kit('perf', 'report');
    assert.match(report.stdout, /idle/, tail(report));
  });
} finally {
  await check('dev down stops it', () => {
    const r = kit('runtime', 'dev', 'down');
    assert.equal(r.status, 0, tail(r));
    assert.equal(JSON.parse(kit('runtime', 'status').stdout).server, null);
  });
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join('; ')}` : '\nAll checks passed');
process.exitCode = failures.length ? 1 : 0;
