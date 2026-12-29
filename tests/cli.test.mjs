import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserScript } from '../src/browser-script.mjs';

const bin = fileURLToPath(new URL('../bin/iwsdk-agent-kit.mjs', import.meta.url));
const kit = fileURLToPath(new URL('../', import.meta.url));
/** A project whose node_modules/.bin/iwsdk records every call it gets, with an isolated runtime guard. */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-cli-'));
  mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
  const fake = join(root, 'node_modules', '.bin', 'iwsdk');
  writeFileSync(fake, `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(join(root, 'calls.log'))}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
  chmodSync(fake, 0o755);
  const env = { ...process.env, IWSDK_RUNTIME_GUARD_DIR: join(root, 'guard'), IWSDK_RUNTIME_SCOPE: 'workspace' };
  const run = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: root, env, encoding: 'utf8', timeout: 20000 });
  const calls = () => existsSync(join(root, 'calls.log')) ? readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { root, run, calls };
}

test('help lists every command group once', () => {
  const r = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  for (const group of ['Setup', 'Runtime', 'Performance']) assert.match(r.stdout, new RegExp(group));
  const unknown = spawnSync(process.execPath, [bin, 'nope'], { encoding: 'utf8' });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Unknown command: nope/);
  for (const command of ['batch', 'cache-audit']) {
    const removed = spawnSync(process.execPath, [bin, command, 'status'], { encoding: 'utf8' });
    assert.equal(removed.status, 1);
    assert.match(removed.stderr, /was removed in kit 0\.8/);
  }
});

test('runtime shorthands reach the guard with the same defaults the old npm scripts had', () => {
  const p = project();
  try {
    assert.equal(JSON.parse(p.run('runtime', 'status').stdout).scope, 'workspace');
    // smoke = run --require-server --gpu-check --require-hardware -- COMMAND: refused without this worktree's server.
    const sentinel = join(p.root, 'ran.txt');
    const smoke = p.run('runtime', 'smoke', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(sentinel)}, 'x')`);
    assert.notEqual(smoke.status, 0);
    assert.match(smoke.stderr, /No guarded IWSDK dev server; start one with npm run runtime -- dev up/);
    assert.equal(existsSync(sentinel), false);
    // dev up and dev restart both default to a headless, automatable browser.
    assert.equal(p.run('runtime', 'dev', 'up').status, 0);
    assert.equal(p.run('runtime', 'dev', 'restart').status, 0);
    assert.deepEqual(p.calls(), [['dev', 'up', '--headless', '--allow-browser-automation'],
      ['dev', 'restart', '--headless', '--allow-browser-automation']]);
    // perf daily holds the lease through the guard, so it also needs this worktree's server.
    p.run('runtime', 'dev', 'down');
    const daily = p.run('perf', 'daily', '--profile', 'x', '--scenario', 'idle', '--build', 'dev');
    assert.notEqual(daily.status, 0);
    assert.match(daily.stderr, /No guarded IWSDK dev server/);
    assert.match(p.run('runtime', 'patch-gpu').stdout, /not installed; skipped/);
  } finally { rmSync(p.root, { recursive: true, force: true }); }
});

test('runtime gpu fails on software rendering without extra flags', () => {
  const p = project();
  try {
    assert.equal(p.run('runtime', 'dev', 'up').status, 0);
    const report = info => writeFileSync(join(p.root, 'node_modules', '.bin', 'iwsdk'),
      `#!/usr/bin/env node\nconsole.log(${JSON.stringify(JSON.stringify({ ok: true, data: { result: info } }))});\n`);
    report({ renderer: 'ANGLE (SwiftShader)', software: true, fps: 1 });
    for (const flags of [[], ['--require-hardware']]) {
      const gpu = p.run('runtime', 'gpu', ...flags);
      assert.equal(gpu.status, 1);
      assert.match(gpu.stderr, /software renderer detected.*SwiftShader/);
    }
    report({ renderer: 'ANGLE (Apple M4)', software: false, fps: 60 });
    const hardware = p.run('runtime', 'gpu');
    assert.equal(hardware.status, 0, hardware.stderr);
    assert.equal(JSON.parse(hardware.stdout).fps, 60);
  } finally { rmSync(p.root, { recursive: true, force: true }); }
});

test('--target is the kit option only before a wrapped command', () => {
  const p = project();
  const other = project();
  const print = [process.execPath, '-e', 'console.log(JSON.stringify([process.cwd(), ...process.argv.slice(1)]))', 'x'];
  const last = r => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
  try {
    const home = realpathSync(p.root), away = realpathSync(other.root);
    assert.deepEqual(last(p.run('runtime', 'run', '--', ...print, '--target', 'sub')), [home, 'x', '--target', 'sub']);
    assert.deepEqual(last(p.run('runtime', 'run', '--target', other.root, '--', ...print)), [away, 'x']);
    // smoke has no separator: everything after it is the command, apart from a --target right behind it.
    for (const q of [p, other]) {
      assert.equal(p.run('runtime', 'dev', 'up', '--target', q.root).status, 0);
      writeFileSync(join(q.root, 'node_modules', '.bin', 'iwsdk'),
        `#!/usr/bin/env node\nconsole.log('{"ok":true,"data":{"renderer":"Apple M4","fps":60}}');\n`);
    }
    assert.deepEqual(last(p.run('runtime', 'smoke', ...print, '--target', 'sub')), [home, 'x', '--target', 'sub']);
    assert.deepEqual(last(p.run('runtime', 'smoke', '--target', other.root, ...print)), [away, 'x']);
  } finally { for (const q of [p, other]) rmSync(q.root, { recursive: true, force: true }); }
});

test('browser-realm scripts are passed to IWSDK as paths inside the project', () => {
  // Inside: a normal install keeps the kit in the project's node_modules.
  assert.equal(browserScript('check-gpu-renderer.mjs', kit), join('src', 'check-gpu-renderer.mjs'));
  // Outside (hoisted monorepo, npm link): a copy is staged under the project's node_modules/.cache.
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-browser-script-'));
  try {
    const path = browserScript('performance-sample.mjs', root);
    assert.equal(path, join('node_modules', '.cache', 'iwsdk-agent-kit', 'performance-sample.mjs'));
    assert.equal(readFileSync(join(root, path), 'utf8'), readFileSync(join(kit, 'src', 'performance-sample.mjs'), 'utf8'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
