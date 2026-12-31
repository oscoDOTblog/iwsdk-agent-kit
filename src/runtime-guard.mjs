#!/usr/bin/env node
// Cooperative per-user guard: legacy shared scope or independent canonical workspace scopes.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, statSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { browserScript } from './browser-script.mjs';
import { detectHarness } from './harness.mjs';

export function runtimeScope() {
  const scope = process.env.IWSDK_RUNTIME_SCOPE || 'shared';
  if (!['shared', 'workspace'].includes(scope)) throw new Error('IWSDK_RUNTIME_SCOPE must be shared or workspace');
  return scope;
}
export const guardRoot = () => {
  // GK_RUNTIME_GUARD_DIR is a deprecated alias kept so guards started by older project copies still match.
  const base = resolve(process.env.IWSDK_RUNTIME_GUARD_DIR || process.env.GK_RUNTIME_GUARD_DIR ||
    join(tmpdir(), 'iwsdk-runtime-guard-' + (process.getuid?.() ?? process.env.USER ?? 'unknown')));
  return runtimeScope() === 'workspace'
    ? join(base, 'workspaces', createHash('sha256').update(worktree()).digest('hex'))
    : base;
};
const pathFor = name => join(guardRoot(), name);
const lockPath = () => pathFor('iwer.lock');
const recoveringPath = () => pathFor('iwer.recovering');
const serverPath = () => pathFor('dev-server.json');
const json = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const worktree = () => realpathSync.native(process.cwd());
const init = () => mkdirSync(guardRoot(), { recursive: true, mode: 0o700 });

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}
export function runtimeStatus() {
  init();
  const locked = existsSync(lockPath());
  const owner = json(join(lockPath(), 'owner.json'));
  return {
    locked, owner: owner ? { ...owner, alive: pidAlive(owner.pid) } : null,
    ageMs: locked ? Math.max(0, Math.round(Date.now() - statSync(lockPath()).mtimeMs)) : null,
    recovering: existsSync(recoveringPath()),
    server: json(serverPath()), directory: guardRoot(), scope: runtimeScope(),
  };
}
// For cooperating project smoke entrypoints. A token is not an OS security boundary.
export function assertRuntimeLease() {
  const status = runtimeStatus();
  if (!status.locked || !status.owner?.alive || status.owner.worktree !== worktree() ||
      status.owner.token !== process.env.IWSDK_RUNTIME_GUARD_TOKEN ||
      status.owner.pid !== Number(process.env.IWSDK_RUNTIME_GUARD_OWNER_PID)) {
    throw new Error('XR runtime not reserved; run this through npm run runtime -- smoke COMMAND (or runtime run)');
  }
  return status.owner;
}
export async function acquireRuntime({ operation = 'runtime', waitMs = 0 } = {}) {
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 600000)
    throw new Error('--wait-ms must be 0..600000');
  init();
  const until = Date.now() + waitMs;
  const token = randomUUID();
  for (;;) {
    if (!existsSync(recoveringPath())) {
      try {
        mkdirSync(lockPath(), { mode: 0o700 });
        const owner = { version: 1, token, pid: process.pid, worktree: worktree(),
          operation, startedAt: new Date().toISOString(),
          harness: detectHarness() ?? 'unknown' };
        const tmp = join(lockPath(), token + '.tmp');
        writeFileSync(tmp, JSON.stringify(owner) + '\n', { flag: 'wx' });
        renameSync(tmp, join(lockPath(), 'owner.json'));
        return { owner, release() {
          if (json(join(lockPath(), 'owner.json'))?.token !== token) return false;
          rmSync(lockPath(), { recursive: true, force: true });
          return true;
        } };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    if (Date.now() >= until) {
      const current = runtimeStatus();
      const owner = current.owner;
      throw new Error('Shared IWSDK runtime busy: ' +
        (owner ? 'PID ' + owner.pid + ' (' + owner.operation + ', ' + owner.worktree + ')' +
          (owner.alive ? ' is running' : ' is dead; recover --approve after checking for children') :
          'owner is initializing or unknown') + '. Use --wait-ms 120000 or npm run runtime -- status.');
    }
    await sleep(Math.min(250, Math.max(1, until - Date.now())));
  }
}
// Manual only: a killed parent may leave an active browser subprocess behind.
export function recoverRuntime(approved) {
  if (!approved) throw new Error('Recovery requires --approve; inspect orphaned browser processes first');
  const snapshot = runtimeStatus();
  if (!snapshot.locked) return { recovered: false };
  if (snapshot.owner?.alive) throw new Error('Refuse recovery: live owner PID ' + snapshot.owner.pid);
  if (snapshot.ageMs < 5000) throw new Error('Refuse recovery: lock younger than 5 seconds');
  try { mkdirSync(recoveringPath(), { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Recovery already running'); throw error; }
  try {
    const now = runtimeStatus();
    if (now.owner?.alive || now.owner?.token !== snapshot.owner?.token)
      throw new Error('Lock owner changed; refusing recovery');
    const old = pathFor('iwer.stale-' + randomUUID());
    renameSync(lockPath(), old);
    rmSync(old, { recursive: true, force: true });
    return { recovered: true, previousOwner: snapshot.owner };
  } finally { rmSync(recoveringPath(), { recursive: true, force: true }); }
}
function numberOption(args, name, fallback) {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  if (!/^\d+$/.test(args[i + 1] ?? '')) throw new Error(name + ' requires integer milliseconds');
  const value = Number(args[i + 1]); args.splice(i, 2); return value;
}
function flag(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1); return true;
}
export function assertServerOwnership(required = false) {
  const server = json(serverPath());
  if (!server && required) throw new Error('No guarded IWSDK dev server; start one with npm run runtime -- dev up');
  if (server && server.worktree !== worktree())
    throw new Error('IWSDK dev server owned by another worktree: ' + server.worktree +
      '. Do not restart or test against its live browser.');
  return server;
}
export async function runProcess(command, args, env = process.env) {
  if (!command) throw new Error('Missing command');
  return new Promise((done, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env });
    const interrupt = () => child.kill('SIGINT');
    const terminate = () => child.kill('SIGTERM');
    process.on('SIGINT', interrupt); process.on('SIGTERM', terminate);
    let finished = false;
    function finish(code, signal, error) {
      if (finished) return; finished = true;
      process.off('SIGINT', interrupt); process.off('SIGTERM', terminate);
      if (error) reject(error);
      else done(signal ? (signal === 'SIGINT' ? 130 : 143) : (code ?? 1));
    }
    child.once('error', error => finish(null, null, error));
    child.once('close', (code, signal) => finish(code, signal));
  });
}
const cli = () => {
  const path = resolve('node_modules', '.bin', 'iwsdk');
  if (!existsSync(path)) throw new Error('Local IWSDK CLI missing; run npm ci in this worktree');
  return path;
};
export function inspectGpu({ requireHardware = false } = {}) {
  const result = spawnSync(cli(), ['browser', 'run', browserScript('check-gpu-renderer.mjs')],
    { encoding: 'utf8', timeout: 90000, maxBuffer: 8e6 });
  if (result.error || result.status !== 0)
    throw new Error('GPU diagnostic failed: ' + (result.error?.message || result.stderr || result.status));
  let envelope;
  try { envelope = JSON.parse(result.stdout); }
  catch { throw new Error('GPU diagnostic returned non-JSON output'); }
  if (envelope.ok === false) throw new Error('GPU diagnostic error: ' + JSON.stringify(envelope.error));
  const info = envelope.data?.result ?? envelope.data ?? envelope;
  if (typeof info.renderer !== 'string' || !info.renderer.trim() || /^(undefined|null|unknown)$/i.test(info.renderer) || !Number.isFinite(info.fps))
    throw new Error('GPU diagnostic did not report a renderer and FPS');
  const report = { renderer: info.renderer, fps: info.fps,
    software: info.software === true || /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(info.renderer) };
  if (requireHardware && report.software)
    throw new Error('SwiftShader or other software renderer detected; a hardware GPU is required: ' + JSON.stringify(report));
  return report;
}
/** Whether IWSDK reports a running dev server for this worktree. */
function serverRunning() {
  const status = spawnSync(cli(), ['dev', 'status'], { encoding: 'utf8', timeout: 30000, maxBuffer: 8e6 });
  try { return JSON.parse(status.stdout).data?.state?.running === true; } catch { return false; }
}
function recordServer(action) {
  const owner = { worktree: worktree(), action, port: Number(process.env.IWSDK_DEV_PORT || process.env.GK_DEV_PORT) || null,
    recordedAt: new Date().toISOString() };
  const tmp = serverPath() + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(owner) + '\n', { flag: 'wx' });
  renameSync(tmp, serverPath());
  return owner;
}
export async function main(argv = process.argv.slice(2)) {
  const [action, ...original] = argv;
  if (!action || ['help', '--help'].includes(action)) {
    console.log('runtime: status | recover --approve | dev up|restart|down|status [flags] | gpu | smoke COMMAND | run [--require-server] [--gpu-check] [--require-hardware] [--wait-ms N] -- COMMAND | shards | patch-gpu');
    return 0;
  }
  if (action === 'status') { console.log(JSON.stringify(runtimeStatus(), null, 2)); return 0; }
  if (action === 'recover') { console.log(JSON.stringify(recoverRuntime(original.includes('--approve')), null, 2)); return 0; }
  const separator = action === 'run' ? original.indexOf('--') : -1;
  const args = separator < 0 ? [...original] : original.slice(0, separator);
  const commandArgs = separator < 0 ? [] : original.slice(separator + 1);
  const waitMs = numberOption(args, '--wait-ms', 0);
  if (action === 'dev' && args.some(arg => arg === '--workspace' || arg.startsWith('--workspace='))) {
    throw new Error('Run managed dev commands from the target worktree; --workspace overrides are not allowed');
  }
  if (action === 'dev' && args[0] === 'status') {
    console.log(JSON.stringify({ recordedOwner: runtimeStatus().server }));
    return await runProcess(cli(), ['dev', 'status']);
  }
  const held = await acquireRuntime({ operation: action + ' ' + original.join(' '), waitMs });
  try {
    if (action === 'gpu') {
      assertServerOwnership(true);
      flag(args, '--require-hardware'); // always on here; still accepted from 0.6 and 0.7 callers
      if (args.length) throw new Error('Unsupported GPU options: ' + args.join(' '));
      console.log(JSON.stringify(inspectGpu({ requireHardware: true }), null, 2));
      return 0;
    }
    if (action === 'dev') {
      const sub = args.shift();
      if (!['up', 'down', 'restart'].includes(sub)) throw new Error('dev supports up/restart/down/status');
      if (args.includes('--foreground')) throw new Error('Guarded dev server must be detached; remove --foreground');
      assertServerOwnership(false);
      // up and restart default to a headless browser that runtime smokes can drive.
      const flags = sub !== 'down' && args.length === 0 ? ['--headless', '--allow-browser-automation'] : args;
      const code = await runProcess(cli(), ['dev', sub, ...flags]);
      if (!code) {
        if (sub === 'down') rmSync(serverPath(), { force: true });
        else console.log(JSON.stringify({ managedServer: recordServer(sub) }));
      } else if (sub !== 'down' && serverRunning()) {
        // IWSDK 1.4 exits 1 when only the browser failed to start. Its dev server is still up, so keep track of it.
        console.log(JSON.stringify({ managedServer: recordServer(sub) }));
        console.error('The dev server is running, but its browser did not start; the output above says why. ' +
          'Fix that and run npx iwsdk runtime recover, or stop the server with npm run runtime -- dev down.');
      }
      return code;
    }
    if (action === 'run') {
      const required = flag(args, '--require-server');
      const gpuCheck = flag(args, '--gpu-check');
      const requireHardware = flag(args, '--require-hardware');
      if (requireHardware && !gpuCheck) throw new Error('--require-hardware requires --gpu-check');
      if (required || gpuCheck) assertServerOwnership(true);
      if (args.length || !commandArgs.length) throw new Error('Usage: run [options] -- COMMAND [args]');
      if (gpuCheck) console.log(JSON.stringify({ gpuPreflight: inspectGpu({ requireHardware }) }));
      return await runProcess(commandArgs[0], commandArgs.slice(1), {
        ...process.env, IWSDK_RUNTIME_GUARD_TOKEN: held.owner.token,
        IWSDK_RUNTIME_GUARD_OWNER_PID: String(process.pid),
      });
    }
    throw new Error('Unknown guard operation: ' + action);
  } finally { held.release(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; })
    .catch(error => { console.error('runtime-guard:', error.message); process.exitCode = 1; });
}
