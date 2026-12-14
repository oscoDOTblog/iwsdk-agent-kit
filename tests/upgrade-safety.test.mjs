import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, NPM_SCRIPTS, TEMPLATES, TEMPLATE_VERSIONS } from '../src/install.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const fixtures = fileURLToPath(new URL('./fixtures/kit-0.6/', import.meta.url));
const kit = fileURLToPath(new URL('../', import.meta.url));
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

test('fresh install copies no runner, adds three npm aliases and is idempotent', () => {
  const root = project({ test: 'node --test' });
  const preview = install(root, { dryRun: true });
  assert.ok(preview.some(x => x.action === 'create'));
  assert.equal(existsSync(join(root, 'AGENTS.md')), false, 'dry run writes nothing');
  install(root);
  assert.equal(existsSync(join(root, 'scripts')), false);
  assert.equal(existsSync(manifest(root)), false);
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
  assert.equal(preview.filter(x => x.action === 'remove').length, before.length + 1, 'copies plus manifest');
  assert.deepEqual(readdirSync(join(root, 'scripts')), before, 'dry run removes nothing');
  const actions = install(root);
  assert.ok(!actions.some(x => x.action === 'conflict'), JSON.stringify(actions.filter(x => x.action === 'conflict')));
  assert.equal(existsSync(join(root, 'scripts')), false, 'empty scripts/ folder removed');
  assert.equal(existsSync(manifest(root)), false);
  for (const a of actions.filter(x => x.action === 'backup' && x.path.includes('/scripts/'))) {
    assert.match(readFileSync(a.backup, 'utf8'), /0\.6 copy/);
  }
  assert.deepEqual(pkgScripts(root), { dev: 'vite', ...NPM_SCRIPTS }, 'old defaults removed, project scripts kept');
  // Unmodified 0.6 agent definitions are brought up to date, with a backup.
  for (const [, to] of TEMPLATES) {
    const current = readFileSync(join(kit, 'templates', to), 'utf8');
    const changed = current !== readFileSync(join(fixtures, to), 'utf8');
    assert.ok(actions.some(x => x.path === join(root, to) && x.action === (changed ? 'update' : 'unchanged')), to);
    if (changed) assert.ok(actions.some(x => x.path === join(root, to) && x.action === 'backup'), to);
    assert.equal(readFileSync(join(root, to), 'utf8'), current);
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

test('customized agent definitions and project commands are kept', () => {
  const root = project({ dev: 'vite', postinstall: 'node custom.mjs', 'test:runtime': 'node game-smoke.mjs', runtime: 'my own runtime' });
  mkdirSync(join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(root, '.claude', 'agents', 'feature-engineer.md'), '# my own worker\n');
  const actions = install(root);
  assert.ok(actions.some(x => x.action === 'conflict' && x.path.endsWith('.claude/agents/feature-engineer.md')));
  assert.ok(actions.some(x => x.action === 'conflict' && x.reason === 'Existing script runtime'));
  assert.equal(readFileSync(join(root, '.claude', 'agents', 'feature-engineer.md'), 'utf8'), '# my own worker\n');
  const scripts = pkgScripts(root);
  assert.equal(scripts.runtime, 'my own runtime');
  for (const name of ['dev', 'postinstall', 'test:runtime']) assert.ok(scripts[name]);
  assert.equal(JSON.parse(readFileSync(join(root, 'iwsdk-agent-kit.config.json'), 'utf8')).agentExecution.subagentsEnabled, false);
});

test('every shipped agent definition is listed in templates/versions.json', () => {
  // init only updates a project's copy that matches a listed version. Add the new hash when you change a template.
  for (const [from, to] of TEMPLATES) {
    assert.ok(TEMPLATE_VERSIONS[to]?.includes(hash(readFileSync(join(kit, from), 'utf8'))), `add sha256 of ${from} to templates/versions.json`);
  }
});
