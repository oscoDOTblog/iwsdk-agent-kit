import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { acquireRuntime, runtimeStatus, recoverRuntime, assertServerOwnership, inspectGpu } from '../src/runtime-guard.mjs';

const cli = resolve('src/runtime-guard.mjs');
function isolated() {
  const dir = mkdtempSync(join(tmpdir(), 'iwsdk-kit-runtime-'));
  process.env.IWSDK_RUNTIME_GUARD_DIR = dir;
  process.env.IWSDK_RUNTIME_SCOPE = 'shared';
  return dir;
}
function run(args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: resolve('.'), encoding: 'utf8',
    env: { ...process.env, ...env }, timeout: 12000,
  });
}
test('one process owns the browser/XR lock and a second process cannot interrupt it', async () => {
  const root = isolated();
  try {
    const held = await acquireRuntime({ operation: 'claude-b smoke wand' });
    assert.equal(runtimeStatus().locked, true);
    assert.equal(runtimeStatus().owner.pid, process.pid);
    assert.match(runtimeStatus().owner.operation, /smoke wand/);
    const other = run(['run', '--', process.execPath, '-e', 'process.exit(0)']);
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /Shared IWSDK runtime busy/);
    assert.match(other.stderr, new RegExp('PID ' + process.pid));
    assert.equal(held.release(), true);
    const next = run(['run', '--', process.execPath, '-e', 'process.exit(0)']);
    assert.equal(next.status, 0, next.stderr);
    assert.equal(runtimeStatus().locked, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('the lease names the coding tool, and odd markers never block it', async () => {
  const root = isolated();
  const names = ['CLAUDECODE', 'OPENCODE_SESSION_ID', 'IWSDK_AGENT_COORDINATOR'];
  try {
    for (const [env, expected] of [
      [{}, 'unknown'], [{ OPENCODE_SESSION_ID: 'ses_1' }, 'opencode'], [{ CLAUDECODE: '1' }, 'claude'],
      [{ CLAUDECODE: '1', OPENCODE_SESSION_ID: 'ses_1' }, 'unknown'], [{ IWSDK_AGENT_COORDINATOR: 'other' }, 'other'],
    ]) {
      for (const name of names) delete process.env[name];
      Object.assign(process.env, env);
      const held = await acquireRuntime();
      assert.equal(held.owner.harness, expected);
      held.release();
    }
  } finally {
    for (const name of names) delete process.env[name];
    rmSync(root, { recursive: true, force: true });
  }
});
test('bounded waiting works across separate processes, and never starts overlapping commands', async () => {
  const root = isolated();
  try {
    const first = spawn(process.execPath, [cli, 'run', '--', process.execPath, '-e',
      'setTimeout(() => process.exit(0), 450)'], { cwd: resolve('.'),
      env: { ...process.env }, stdio: 'ignore' });
    for (let i = 0; i < 40 && !runtimeStatus().locked; i++) await pause(25);
    assert.equal(runtimeStatus().locked, true, 'first process must acquire the lock');
    const second = run(['run', '--wait-ms', '2000', '--', process.execPath, '-e', 'process.exit(0)']);
    assert.equal(second.status, 0, second.stderr);
    await new Promise(done => first.once('close', done));
    assert.equal(runtimeStatus().locked, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('recovery refuses active owners and needs approval after a crashed process', async () => {
  const root = isolated();
  try {
    const proc = spawn(process.execPath, ['-e',
      'import("./src/runtime-guard.mjs").then(async m => { await m.acquireRuntime({operation:"crash fixture"}); setInterval(() => {}, 1000); })'],
    { cwd: resolve('.'), env: { ...process.env }, stdio: 'ignore' });
    for (let i = 0; i < 40 && !runtimeStatus().locked; i++) await pause(25);
    assert.equal(runtimeStatus().locked, true);
    assert.throws(() => recoverRuntime(false), /requires --approve/);
    assert.throws(() => recoverRuntime(true), /live owner/);
    proc.kill('SIGKILL');
    await new Promise(done => proc.once('close', done));
    assert.equal(runtimeStatus().owner.alive, false);
    // Protect against a crashed process still initializing, even if PID has exited.
    assert.throws(() => recoverRuntime(true), /younger than 5 seconds/);
    const lock = join(root, 'iwer.lock');
    const { utimesSync } = await import('node:fs');
    const stale = new Date(Date.now() - 10000);
    utimesSync(lock, stale, stale);
    assert.equal(recoverRuntime(true).recovered, true);
    assert.equal(runtimeStatus().locked, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('runtime ownership refuses another worktree rather than probing its browser', () => {
  const root = isolated();
  try {
    mkdirSync(root, { recursive: true });
    assert.throws(() => assertServerOwnership(true), /No guarded IWSDK dev server/);
    writeFileSync(join(root, 'dev-server.json'), JSON.stringify({ worktree: resolve('.'), port: 8081 }));
    assert.equal(assertServerOwnership(true).port, 8081);
    writeFileSync(join(root, 'dev-server.json'), JSON.stringify({ worktree: '/some-other-worktree', port: 8082 }));
    assert.throws(() => assertServerOwnership(true), /owned by another worktree/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('GPU preflight detects software fallback and honors hardware-only checks', () => {
  const root = isolated();
  const previous = process.cwd();
  const fixture = mkdtempSync(join(tmpdir(), 'iwsdk-kit-gpu-'));
  try {
    mkdirSync(join(fixture, 'node_modules', '.bin'), { recursive: true });
    const script = join(fixture, 'node_modules', '.bin', 'iwsdk');
    writeFileSync(script, '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ok:true,data:{result:{renderer:"ANGLE (SwiftShader)",software:true,fps:1}}}));\n');
    chmodSync(script, 0o755);
    process.chdir(fixture);
    assert.deepEqual(inspectGpu(), { renderer: 'ANGLE (SwiftShader)', fps: 1, software: true });
    assert.throws(() => inspectGpu({ requireHardware: true }), /SwiftShader or other software renderer detected/);
    writeFileSync(script, '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ok:true,data:{result:{renderer:"ANGLE (Intel Iris Xe)",software:false,fps:52}}}));\n');
    assert.equal(inspectGpu({ requireHardware: true }).fps, 52);
  } finally {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
    rmSync(fixture, { recursive: true, force: true });
  }
});
test('CLI refuses runtime smoke without registered dev server before launching command', () => {
  const root = isolated();
  try {
    const sentinel = join(root, 'should-not-run.txt');
    const result = run(['run', '--require-server', '--', process.execPath, '-e',
      'require("fs").writeFileSync(' + JSON.stringify(sentinel) + ',"bad")']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /No guarded IWSDK dev server/);
    assert.equal(existsSync(sentinel), false);
    assert.equal(runtimeStatus().locked, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('workspace scope allows concurrent independent worktrees while excluding same-worktree commands', async () => {
  const root = isolated();
  const previous = process.cwd();
  const a = join(root, 'a'), b = join(root, 'b');
  mkdirSync(a); mkdirSync(b);
  process.env.IWSDK_RUNTIME_SCOPE = 'workspace';
  let held;
  try {
    process.chdir(a);
    held = await acquireRuntime({ operation: 'agent a' });
    const first = runtimeStatus();
    assert.equal(first.scope, 'workspace');
    const invoke = cwd => spawnSync(process.execPath, [cli, 'run', '--', process.execPath, '-e', 'process.exit(0)'],
      { cwd, env: { ...process.env }, encoding: 'utf8', timeout: 12000 });
    assert.match(invoke(a).stderr, /Shared IWSDK runtime busy/);
    const independent = invoke(b);
    assert.equal(independent.status, 0, independent.stderr);
    assert.equal(runtimeStatus().owner.token, held.owner.token);
    assert.equal(held.release(), true);
    held = undefined;
    process.chdir(b);
    assert.notEqual(runtimeStatus().directory, first.directory);
    assert.equal(runtimeStatus().locked, false);
    assert.equal(runtimeStatus().server, null);
    const override = spawnSync(process.execPath, [cli, 'dev', 'up', '--workspace', a],
      { cwd: b, env: { ...process.env }, encoding: 'utf8', timeout: 12000 });
    assert.notEqual(override.status, 0);
    assert.match(override.stderr, /--workspace overrides are not allowed/);
  } finally {
    if (held) { process.chdir(a); held.release(); }
    process.chdir(previous);
    process.env.IWSDK_RUNTIME_SCOPE = 'shared';
    rmSync(root, { recursive: true, force: true });
  }
});
test('GPU patch finds the Linux line in any dist file, applies once and never guesses', async () => {
  const { patchGpu } = await import('../src/patch-iwsdk-gpu.mjs');
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-kit-patch-'));
  const dist = join(root, 'node_modules', '@iwsdk', 'vite-plugin-dev', 'dist');
  try {
    assert.match(patchGpu(root, 'linux').message, /not installed/);
    mkdirSync(dist, { recursive: true });
    const line = "    return { kind: 'hardware', useGl: 'angle', useAngle: 'gl', reason: 'auto' };\n";
    writeFileSync(join(dist, 'index.js'), 'export * from "./index-abc123.js";\n');
    writeFileSync(join(dist, 'index-abc123.js'), 'function pick() {\n' + line + '}\n'); // 1.3 moved it to a chunk
    assert.match(patchGpu(root, 'darwin').message, /Linux only/);
    const first = patchGpu(root, 'linux');
    assert.equal(first.changed, true);
    assert.match(readFileSync(join(dist, 'index-abc123.js'), 'utf8'), /useAngle: 'gl-egl'/);
    assert.equal(patchGpu(root, 'linux').changed, false, 'second run is a no-op');
    writeFileSync(join(dist, 'index-abc123.js'), line + line);
    assert.match(patchGpu(root, 'linux').message, /found 2/, 'two copies: plugin changed, leave it alone');
    assert.equal(readFileSync(join(dist, 'index-abc123.js'), 'utf8'), line + line);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a dev server left running by a failed browser launch is recorded, a failed server is not', () => {
  const project = mkdtempSync(join(tmpdir(), 'iwsdk-kit-dev-up-'));
  try {
    mkdirSync(join(project, 'node_modules', '.bin'), { recursive: true });
    const bin = join(project, 'node_modules', '.bin', 'iwsdk');
    const fake = running => { writeFileSync(bin, `#!/usr/bin/env node
if (process.argv[3] === 'status') console.log(JSON.stringify({ ok: true, data: { state: { running: ${running} } } }));
else process.exit(process.argv[3] === 'down' ? 0 : 1);
`); chmodSync(bin, 0o755); };
    const guard = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: project, encoding: 'utf8', timeout: 20000,
      env: { ...process.env, IWSDK_RUNTIME_GUARD_DIR: join(project, 'guard'), IWSDK_RUNTIME_SCOPE: 'workspace' } });
    const recorded = () => JSON.parse(guard('status').stdout).server;
    fake(false);
    assert.equal(guard('dev', 'up').status, 1);
    assert.equal(recorded(), null);
    fake(true);
    const up = guard('dev', 'up');
    assert.equal(up.status, 1, 'the failure is still reported');
    assert.match(up.stderr, /dev server is running, but its browser did not start/);
    assert.equal(recorded().action, 'up');
    assert.equal(guard('dev', 'down').status, 0);
    assert.equal(recorded(), null);
  } finally { rmSync(project, { recursive: true, force: true }); }
});
