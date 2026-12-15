import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { detectCoordinator, readProviderPolicy, enforceProviderIsolation, resolveConfiguredBackend } from '../src/provider-policy.mjs';
import { main } from '../src/orchestrator.mjs';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
function createRepo(backend = 'codex') {
  const dir = mkdtempSync(join(tmpdir(), 'iwsdk-provider-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test User');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(dir, 'package.json'), '{"name":"test-project"}\n');
  writeFileSync(join(dir, 'iwsdk-agent-kit.config.json'),
    JSON.stringify({ backend, providerIsolation: 'strict', baseBranch: 'main', agentExecution: { subagentsEnabled: true } }));
  writeFileSync(join(dir, 'features.json'), JSON.stringify({
    id: 'provider-test',
    features: [{
      id: 'toy', description: 'Implement a sandbox toy', owns: ['src/toys/'],
      acceptance: ['Toy works'], interfaces: 'none',
      contentChanges: false, runtimeRequired: false,
    }],
  }));
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'initial');
  return dir;
}
function statePath(dir) {
  return join(dir, '.git', 'agent-workflow', 'batches', 'provider-test', 'state.json');
}
function noCoordinatorEnv(fn) {
  const names = ['IWSDK_AGENT_COORDINATOR', 'CODEX_THREAD_ID', 'CLAUDECODE', 'OPENCODE', 'OPENCODE_SESSION_ID'];
  const previous = names.map(name => process.env[name]);
  names.forEach(name => delete process.env[name]);
  return Promise.resolve().then(fn).finally(() => {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
  });
}

test('recognizes known active coordinators and rejects ambiguous signals', () => {
  assert.deepEqual(detectCoordinator({ CODEX_THREAD_ID: 'thread-1' }),
    { backend: 'codex', source: 'CODEX_THREAD_ID' });
  assert.deepEqual(detectCoordinator({ CLAUDECODE: '1' }),
    { backend: 'claude', source: 'CLAUDECODE' });
  assert.deepEqual(detectCoordinator({ IWSDK_AGENT_COORDINATOR: 'opencode' }),
    { backend: 'opencode', source: 'IWSDK_AGENT_COORDINATOR' });
  assert.deepEqual(detectCoordinator({ OPENCODE: '1' }), { backend: 'opencode', source: 'OPENCODE' });
  assert.deepEqual(detectCoordinator({ OPENCODE: '1', OPENCODE_SESSION_ID: 'ses_123' }), { backend: 'opencode', source: 'OPENCODE_SESSION_ID' });
  assert.deepEqual(detectCoordinator({ OPENCODE: '0', OPENCODE_SESSION_ID: ' ' }), null);
  assert.deepEqual(detectCoordinator({ OPENCODE: 'false', META_API_KEY: 'fixture' }), null);
  assert.throws(() => detectCoordinator({ OPENCODE: '1', CODEX_THREAD_ID: 'thread' }), /Conflicting coordinator/);
  assert.deepEqual(detectCoordinator({ OPENCODE: '1', CODEX_THREAD_ID: 'thread', IWSDK_AGENT_COORDINATOR: 'codex' }), { backend: 'codex', source: 'IWSDK_AGENT_COORDINATOR' });
  assert.deepEqual(detectCoordinator({}), null);
  assert.throws(() => detectCoordinator({ CODEX_THREAD_ID: 'a', CLAUDECODE: '1' }),
    /Conflicting coordinator/);
});

test('default policy locks the project provider and never silently permits a second CLI', () => {
  const policy = { configuredBackend: 'codex', coordinator: null };
  assert.deepEqual(enforceProviderIsolation(policy, ['codex'], [], 'start').requested, ['codex']);
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], [], 'plan'),
    /Provider isolation blocked plan/);
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], ['--approve'], 'start'),
    /Provider isolation blocked start/);
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], ['--allow-cross-provider', 'claude'], 'start'),
    /Provider isolation blocked start/);
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], ['--allow-cross-provider', 'opencode', '--approve'], 'start'),
    /Provider isolation blocked start/);
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], ['--allow-cross-provider', '--approve'], 'start'),
    /requires a named backend/);
  assert.deepEqual(enforceProviderIsolation(policy, ['codex', 'claude'],
    ['--allow-cross-provider', 'claude', '--approve'], 'start').explicitCrossProviderApprovals, ['claude']);
  assert.throws(() => enforceProviderIsolation(policy, ['claude', 'opencode'],
    ['--allow-cross-provider', 'claude', '--approve'], 'start'), /Provider isolation blocked/);
});

test('detected coordinator must also match; project config alone cannot authorize cross-session use', () => {
  const policy = { configuredBackend: 'claude', coordinator: { backend: 'codex', source: 'CODEX_THREAD_ID' } };
  assert.throws(() => enforceProviderIsolation(policy, ['claude'], [], 'start'), /detected coordinator codex/);
  assert.throws(() => enforceProviderIsolation(policy, ['codex'], [], 'start'), /configured for claude/);
  assert.deepEqual(enforceProviderIsolation(policy, ['claude'],
    ['--allow-cross-provider', 'claude', '--approve'], 'start').explicitCrossProviderApprovals, ['claude']);
});

test('existing config without new setting remains strict; disabling policy is rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iwsdk-policy-config-'));
  writeFileSync(join(dir, 'iwsdk-agent-kit.config.json'), '{"backend":"codex"}');
  const policy = readProviderPolicy(dir, {});
  assert.equal(policy.mode, 'strict');
  assert.equal(policy.configuredBackend, 'codex');
  writeFileSync(join(dir, 'iwsdk-agent-kit.config.json'), '{"backend":"codex","providerIsolation":false}');
  assert.throws(() => readProviderPolicy(dir, {}), /providerIsolation must be "strict"/);
});

test('planning inherits the configured provider rather than silently defaulting to Codex', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('claude');
    await main(['plan', 'features.json'], dir);
    const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
    assert.equal(state.backend, 'claude');
    assert.equal(state.plannedProviderAuthorization.configuredBackend, 'claude');
  }));

test('explicit batch and per-feature overrides are blocked before state is created', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('codex');
    await assert.rejects(main(['plan', 'features.json', '--backend', 'claude'], dir),
      /Provider isolation blocked plan/);
    assert.equal(existsSync(statePath(dir)), false);
    const file = join(dir, 'features.json');
    const batch = JSON.parse(readFileSync(file, 'utf8'));
    batch.features[0].backend = 'claude';
    writeFileSync(file, JSON.stringify(batch));
    await assert.rejects(main(['plan', 'features.json'], dir), /Provider isolation blocked plan/);
    assert.equal(existsSync(statePath(dir)), false);
  }));

test('old Claude batch cannot start after upgrading a Codex-configured project', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('codex');
    await main(['plan', 'features.json'], dir);
    const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
    state.backend = 'claude'; // Simulate a batch created before the isolation upgrade.
    writeFileSync(statePath(dir), JSON.stringify(state));
    await assert.rejects(main(['start', 'provider-test', '--approve'], dir),
      /Provider isolation blocked start/);
    const unchanged = JSON.parse(readFileSync(statePath(dir), 'utf8'));
    assert.equal(unchanged.features[0].status, 'pending');
    assert.equal(unchanged.lastProviderAuthorization, undefined);
    assert.equal(existsSync(unchanged.features[0].worktree), false);
  }));

test('cross-provider authorization at plan does not authorize later start automatically', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('codex');
    await main(['plan', 'features.json', '--backend', 'claude',
      '--allow-cross-provider', 'claude', '--approve'], dir);
    const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
    assert.deepEqual(state.plannedProviderAuthorization.explicitCrossProviderApprovals, ['claude']);
    await assert.rejects(main(['start', 'provider-test', '--approve'], dir),
      /Provider isolation blocked start/);
  }));

test('changing configured provider after plan also blocks an old pending batch', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('codex');
    await main(['plan', 'features.json'], dir);
    writeFileSync(join(dir, 'iwsdk-agent-kit.config.json'),
      '{"backend":"claude","providerIsolation":"strict","baseBranch":"main","agentExecution":{"subagentsEnabled":true}}');
    await assert.rejects(main(['start', 'provider-test', '--approve'], dir),
      /Provider isolation blocked start/);
  }));

test('the CLI an installed project runs also blocks an unauthorized Claude subprocess', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('codex');
    install(dir);
    const child = spawnSync(process.execPath,
      [join(process.cwd(), 'bin', 'iwsdk-agent-kit.mjs'), 'batch', 'plan', 'features.json', '--backend', 'claude'],
      { cwd: dir, encoding: 'utf8', env: {
        ...process.env,
        IWSDK_AGENT_COORDINATOR: 'codex',
      } });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /Provider isolation blocked plan/);
    assert.equal(existsSync(statePath(dir)), false);
  }));

test('backend auto follows the detected harness but never guesses or switches a pinned batch', () => {
  assert.equal(resolveConfiguredBackend(undefined, { backend: 'claude' }), 'codex');
  assert.equal(resolveConfiguredBackend('auto', { backend: 'claude' }), 'claude');
  assert.equal(resolveConfiguredBackend('auto', { backend: 'opencode' }), 'opencode');
  assert.throws(() => resolveConfiguredBackend('unsupported', null), /Unsupported agent backend/);
  assert.throws(() => detectCoordinator({ IWSDK_AGENT_COORDINATOR: 'unsupported' }), /Unsupported agent backend/);
  assert.throws(() => resolveConfiguredBackend('auto', null), /none was detected/);
  for (const provider of ['codex', 'claude', 'opencode']) {
    const dir = createRepo('auto');
    const policy = readProviderPolicy(dir, { IWSDK_AGENT_COORDINATOR: provider });
    assert.equal(policy.configuredBackend, provider);
    assert.equal(policy.auto, true);
    assert.deepEqual(enforceProviderIsolation(policy, [provider], [], 'plan').requested, [provider]);
  }
  const dir = createRepo('auto');
  assert.throws(() => readProviderPolicy(dir, {}), /none was detected/);
  assert.throws(() => readProviderPolicy(dir, { CODEX_THREAD_ID: 'x', CLAUDECODE: '1' }), /Conflicting coordinator/);
});

test('auto backend freezes the planned provider; another harness cannot start it', () => {
  const dir = createRepo('auto');
  const cli = join(process.cwd(), 'bin', 'iwsdk-agent-kit.mjs');
  const runCli = (provider, ...args) => spawnSync(process.execPath,
    [cli, 'batch', ...args], { cwd: dir, encoding: 'utf8',
      env: { ...process.env, IWSDK_AGENT_COORDINATOR: provider } });
  const planned = runCli('claude', 'plan', 'features.json');
  assert.equal(planned.status, 0, planned.stderr);
  const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
  assert.equal(state.backend, 'claude');
  const mismatched = runCli('codex', 'start', 'provider-test', '--approve');
  assert.notEqual(mismatched.status, 0);
  assert.match(mismatched.stderr, /Provider isolation blocked start/);
  assert.equal(existsSync(state.features[0].worktree), false);
  const noCoordinator = spawnSync(process.execPath,
    [cli, 'batch', 'plan', 'features.json'], { cwd: createRepo('auto'), encoding: 'utf8',
      env: { ...process.env, IWSDK_AGENT_COORDINATOR: '', CODEX_THREAD_ID: '', CLAUDECODE: '', OPENCODE: '', OPENCODE_SESSION_ID: '' } });
  assert.notEqual(noCoordinator.status, 0);
  assert.match(noCoordinator.stderr, /none was detected/);
});

test('unresolved auto permits init and doctor but never authorizes worker execution', () =>
  noCoordinatorEnv(async () => {
    const dir = createRepo('auto');
    const report = inspectProject(dir);
    assert.equal(report.providerPolicy.configuredBackend, null);
    assert.equal(report.providerPolicy.auto, true);
    assert.match(report.providerPolicy.warning, /Auto backend unresolved/);
    assert.throws(() => enforceProviderIsolation(report.providerPolicy, ['codex'], ['--approve'], 'start'), /Unresolved provider policy/);
    const configPath = join(dir, 'iwsdk-agent-kit.config.json');
    const original = readFileSync(configPath, 'utf8');
    const preview = install(dir, { dryRun: true });
    assert.ok(preview.some(x => x.action === 'create'));
    assert.ok(!existsSync(join(dir, 'scripts', 'agents.mjs')));
    assert.ok(!install(dir).some(x => x.action === 'conflict' && !/Existing unmanaged/.test(x.reason)));
    assert.equal(readFileSync(configPath, 'utf8'), original);
    // Use a fresh clean fixture for planning so installer-created files do not mask the failure.
    const fresh = createRepo('auto');
    await assert.rejects(main(['plan', 'features.json', '--backend', 'codex'], fresh), /none was detected/);
    assert.equal(existsSync(statePath(fresh)), false);
    const cli = join(process.cwd(), 'bin', 'iwsdk-agent-kit.mjs');
    const child = spawnSync(process.execPath, [cli, 'doctor', '--target', dir], { encoding: 'utf8', env: process.env });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(JSON.parse(child.stdout).providerPolicy.configuredBackend, null);
  }));

test('auto detects OpenCode without requiring an explicit coordinator override', () =>
  noCoordinatorEnv(async () => {
    process.env.OPENCODE = '1';
    const dir = createRepo('auto');
    await main(['plan', 'features.json'], dir);
    const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
    assert.equal(state.backend, 'opencode');
    assert.equal(state.plannedProviderAuthorization.detectedCoordinator, 'opencode');
    delete process.env.OPENCODE;
    await assert.rejects(main(['start', 'provider-test', '--approve'], dir), /none was detected/);
    assert.equal(existsSync(state.features[0].worktree), false);
  }));

test('preflight stops a batch before any worktree or model call when the CLI lacks a flag the kit passes', () =>
  noCoordinatorEnv(async () => {
    const { missingFlags, REQUIRED_FLAGS } = await import('../src/backends.mjs');
    assert.deepEqual(missingFlags('opencode', 'run [message]\n  --standalone  --model  --agent  --format'), []);
    assert.deepEqual(missingFlags('opencode', 'run [message]\n  --model  --agent  --format'), ['--standalone']);
    assert.deepEqual(missingFlags('claude', REQUIRED_FLAGS.claude.filter(f => f !== '--agent').join(' ')), ['--agent']);
    const dir = createRepo('claude');
    const bin = mkdtempSync(join(tmpdir(), 'iwsdk-fake-cli-'));
    // A future Claude CLI that renamed --agent: --version works, --help no longer lists it.
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1" = "--help" ]; then echo "${REQUIRED_FLAGS.claude.filter(f => f !== '--agent').join(' ')}"; else echo 9.9.9; fi\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = bin + ':' + path;
    try {
      await main(['plan', 'features.json'], dir);
      await assert.rejects(main(['start', 'provider-test', '--approve'], dir), /claude --help does not list --agent/);
      const state = JSON.parse(readFileSync(statePath(dir), 'utf8'));
      assert.equal(state.preflight.passed, false);
      assert.equal(state.features[0].status, 'pending');
      assert.equal(existsSync(state.features[0].worktree), false, 'nothing was created or launched');
    } finally { process.env.PATH = path; }
  }));
