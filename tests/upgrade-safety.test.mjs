import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, NPM_SCRIPTS } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { RETIRED_AGENTS } from '../src/retired.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const fixtures = fileURLToPath(new URL('./fixtures/kit-0.6/', import.meta.url));
const fixtures07 = fileURLToPath(new URL('./fixtures/kit-0.7/', import.meta.url));
const manifest = root => join(root, '.iwsdk-agent-kit.manifest.json');
const pkgScripts = root => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
function project(scripts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-upgrade-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'upgrade-test', scripts }, null, 2) + '\n');
  return root;
}
/** A project as kit 0.6 left it: runner copies in scripts/, a hash manifest, 31 npm scripts and 0.6 agent files. */
function installedBy06({ withManifest = true } = {}) {
  const root = project({ dev: 'vite', 'agents:start': 'node scripts/agents.mjs start', 'agents:plan': 'node scripts/agents.mjs plan',
    'dev:managed': 'node scripts/runtime-guard.mjs dev up', 'runtime:smoke': 'node scripts/runtime-guard.mjs run --require-server --gpu-check --require-hardware --' });
  mkdirSync(join(root, 'scripts'));
  const managed = {};
  for (const name of ['agents', 'backends', 'runtime-guard', 'cli-sync']) {
    const text = `// iwsdk-agent-kit 0.6 copy of ${name}\n`;
    writeFileSync(join(root, 'scripts', name + '.mjs'), text);
    managed[`scripts/${name}.mjs`] = hash(text);
  }
  if (withManifest) writeFileSync(manifest(root), JSON.stringify({ version: 1, managed }, null, 2) + '\n');
  cpSync(fixtures, root, { recursive: true });
  return root;
}

test('fresh install copies no runner, adds two npm aliases and is idempotent', () => {
  const root = project({ test: 'node --test' });
  const preview = install(root, { dryRun: true });
  assert.ok(preview.some(x => x.action === 'create'));
  assert.equal(existsSync(join(root, 'AGENTS.md')), false, 'dry run writes nothing');
  install(root);
  assert.equal(existsSync(join(root, 'scripts')), false);
  assert.equal(existsSync(manifest(root)), false);
  for (const path of [...Object.keys(RETIRED_AGENTS), 'iwsdk-agent-kit.config.json']) assert.equal(existsSync(join(root, path)), false, path);
  assert.deepEqual(pkgScripts(root), { test: 'node --test', ...NPM_SCRIPTS });
  assert.ok(install(root).every(x => x.action === 'unchanged'), 'second run changes nothing');
});

test('a project that never used the kit keeps its own scripts/ files', () => {
  const root = project({ build: 'node scripts/agents.mjs' });
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'agents.mjs'), '// the project\'s own script\n');
  writeFileSync(join(root, 'scripts', 'prompt.mjs'), '// the project\'s own script\n');
  const actions = install(root);
  assert.ok(!actions.some(x => x.action === 'conflict' || x.action === 'remove'));
  assert.equal(readFileSync(join(root, 'scripts', 'agents.mjs'), 'utf8'), '// the project\'s own script\n');
  assert.equal(pkgScripts(root).build, 'node scripts/agents.mjs');
});

test('0.6 install migrates: unmodified copies and manifest removed with backups, npm scripts replaced', () => {
  const root = installedBy06();
  const before = readdirSync(join(root, 'scripts'));
  const preview = install(root, { dryRun: true });
  assert.equal(preview.filter(x => x.action === 'remove').length, before.length + 1 + 3, 'copies, manifest and agent definitions');
  assert.deepEqual(readdirSync(join(root, 'scripts')), before, 'dry run removes nothing');
  const actions = install(root);
  assert.ok(!actions.some(x => x.action === 'conflict'), JSON.stringify(actions.filter(x => x.action === 'conflict')));
  assert.equal(existsSync(join(root, 'scripts')), false, 'empty scripts/ folder removed');
  assert.equal(existsSync(manifest(root)), false);
  for (const a of actions.filter(x => x.action === 'backup' && x.path.includes('/scripts/'))) {
    assert.match(readFileSync(a.backup, 'utf8'), /0\.6 copy/);
  }
  assert.deepEqual(pkgScripts(root), { dev: 'vite', ...NPM_SCRIPTS }, 'old defaults removed, project scripts kept');
  for (const path of Object.keys(RETIRED_AGENTS)) {
    assert.equal(existsSync(join(root, path)), false, path);
    assert.ok(actions.some(x => x.path === join(root, path) && x.action === 'backup'), path);
  }
  assert.ok(install(root).every(x => x.action === 'unchanged'));
});

test('one customized copy blocks every change until --force-managed backs it up', () => {
  const root = installedBy06();
  writeFileSync(join(root, 'scripts', 'agents.mjs'), '// customized sandbox policy\n');
  const pkgBefore = readFileSync(join(root, 'package.json'), 'utf8');
  for (const options of [{ dryRun: true }, {}]) {
    const actions = install(root, options);
    assert.ok(actions.every(x => x.action === 'conflict'));
    assert.match(actions[0].reason, /--force-managed/);
    assert.equal(readFileSync(join(root, 'scripts', 'agents.mjs'), 'utf8'), '// customized sandbox policy\n');
    assert.ok(existsSync(join(root, 'scripts', 'backends.mjs')), 'clean copies are not removed alone');
    assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), pkgBefore);
  }
  const forced = install(root, { forceManaged: true });
  const saved = forced.find(x => x.action === 'backup' && x.path.endsWith('scripts/agents.mjs'));
  assert.equal(readFileSync(saved.backup, 'utf8'), '// customized sandbox policy\n');
  assert.equal(existsSync(join(root, 'scripts', 'agents.mjs')), false);
});

test('copies without a manifest (kit 0.5 and earlier) are unproven, so only --force-managed removes them', () => {
  const root = installedBy06({ withManifest: false });
  assert.ok(install(root).some(x => x.action === 'conflict' && x.path.endsWith('scripts/agents.mjs')));
  assert.ok(existsSync(join(root, 'scripts', 'agents.mjs')));
  install(root, { forceManaged: true });
  assert.equal(existsSync(join(root, 'scripts', 'agents.mjs')), false);
});

test('a customized npm script that still runs a copy blocks the migration', () => {
  const root = installedBy06();
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  pkg.scripts['agents:start'] = 'node scripts/agents.mjs start --my-flag';
  writeFileSync(join(root, 'package.json'), JSON.stringify(pkg));
  const actions = install(root);
  assert.ok(actions.some(x => x.action === 'conflict' && /agents:start runs scripts\/agents\.mjs/.test(x.reason)));
  assert.ok(existsSync(join(root, 'scripts', 'agents.mjs')));
});

test('symlinked copies and manifests are never followed', () => {
  const root = installedBy06();
  writeFileSync(join(root, 'outside.txt'), 'do not touch\n');
  rmSync(join(root, 'scripts', 'agents.mjs'));
  symlinkSync(join(root, 'outside.txt'), join(root, 'scripts', 'agents.mjs'));
  assert.ok(install(root, { forceManaged: true }).some(x => x.action === 'conflict' && x.path.endsWith('scripts/agents.mjs')));
  assert.equal(readFileSync(join(root, 'outside.txt'), 'utf8'), 'do not touch\n');
  rmSync(manifest(root));
  symlinkSync(join(root, 'outside.txt'), manifest(root));
  assert.throws(() => install(root), /non-regular installer manifest/);
});

test('project commands that share a name with the kit are kept', () => {
  const root = project({ dev: 'vite', postinstall: 'node custom.mjs', 'test:runtime': 'node game-smoke.mjs', runtime: 'my own runtime', agents: 'my own agents' });
  const actions = install(root);
  assert.ok(actions.some(x => x.action === 'conflict' && x.reason === 'Existing script runtime'));
  const scripts = pkgScripts(root);
  assert.equal(scripts.runtime, 'my own runtime');
  assert.equal(scripts.agents, 'my own agents');
  for (const name of ['dev', 'postinstall', 'test:runtime']) assert.ok(scripts[name]);
});

/** A project as kit 0.7 left it, with the default config and the owner's notes in AGENT_CONTEXT.md. */
function installedBy07(config = {}) {
  const root = project({ dev: 'vite', agents: 'iwsdk-agent-kit batch', ...NPM_SCRIPTS });
  cpSync(fixtures07, root, { recursive: true });
  const context = join(root, 'AGENT_CONTEXT.md');
  writeFileSync(context, readFileSync(context, 'utf8').replace(/<!-- What are we building[^\n]*/, 'A racing game.'));
  writeFileSync(join(root, 'AGENTS.md'), '# Mine\n\n<!-- iwsdk-agent-kit:start -->\nfeature workers and the conductor\n<!-- iwsdk-agent-kit:end -->\n');
  writeFileSync(join(root, 'iwsdk-agent-kit.config.json'), JSON.stringify({ version: 2, baseBranch: 'dev', backend: 'codex',
    providerIsolation: 'strict', maxConcurrency: 2, agentExecution: { subagentsEnabled: false }, ...config }, null, 2));
  return root;
}

test('0.7 install loses everything about batches, keeps the project\'s own words, and backs it all up', () => {
  const root = installedBy07();
  assert.equal(inspectProject(root).batchLeftovers.agents.length, 3);
  const actions = install(root);
  assert.ok(!actions.some(x => x.action === 'conflict'), JSON.stringify(actions.filter(x => x.action === 'conflict')));
  for (const path of [...Object.keys(RETIRED_AGENTS), 'iwsdk-agent-kit.config.json']) {
    assert.equal(existsSync(join(root, path)), false, path);
    assert.ok(existsSync(actions.find(x => x.path === join(root, path) && x.action === 'backup').backup), path);
  }
  assert.equal(existsSync(join(root, '.codex')), true, 'only the emptied agents folder goes');
  assert.equal(existsSync(join(root, '.codex', 'agents')), false);
  assert.deepEqual(pkgScripts(root), { dev: 'vite', ...NPM_SCRIPTS });
  const context = readFileSync(join(root, 'AGENT_CONTEXT.md'), 'utf8');
  assert.match(context, /A racing game\./);
  for (const file of ['AGENT_CONTEXT.md', 'AGENTS.md']) {
    assert.doesNotMatch(readFileSync(join(root, file), 'utf8'), /batch|worker|conductor|coordinator|backend/i, file);
  }
  assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /^# Mine\n/);
  const left = inspectProject(root).batchLeftovers;
  assert.deepEqual(left, { configKeys: [], agents: [], npmAlias: false, scripts: [], batches: [] });
  assert.ok(install(root).every(x => x.action === 'unchanged'));
});

test('upgrading from 0.7 keeps shard settings, edited agent definitions and edited context', () => {
  const smokeShards = { suite: 'scripts/test-runtime.mjs' };
  const root = installedBy07({ verification: { portEnv: 'MY_PORT', workerFirstPort: 8101, smokeShards } });
  writeFileSync(join(root, '.claude', 'agents', 'feature-engineer.md'), '# my own worker\n');
  writeFileSync(join(root, 'AGENT_CONTEXT.md'), '# Notes\n\n## Handoff protocol\n\n- Ours.\n');
  const actions = install(root);
  assert.ok(!actions.some(x => x.action === 'conflict'));
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'iwsdk-agent-kit.config.json'), 'utf8')), { verification: { portEnv: 'MY_PORT', smokeShards } });
  assert.equal(readFileSync(join(root, '.claude', 'agents', 'feature-engineer.md'), 'utf8'), '# my own worker\n');
  assert.equal(readFileSync(join(root, 'AGENT_CONTEXT.md'), 'utf8'), '# Notes\n\n## Handoff protocol\n\n- Ours.\n');
  writeFileSync(join(root, 'iwsdk-agent-kit.config.json'), '{ broken');
  assert.ok(install(root).some(x => x.action === 'conflict' && x.path.endsWith('config.json')));
  assert.equal(readFileSync(join(root, 'iwsdk-agent-kit.config.json'), 'utf8'), '{ broken');
});
