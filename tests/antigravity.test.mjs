import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { MCP_FILE, RULE_FILE, mcpStatus } from '../src/antigravity.mjs';
import { doctorWarnings } from '../src/terminal.mjs';

function project({ installed = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-agy-'));
  writeFileSync(join(root, 'package.json'), '{"name":"agy"}');
  if (installed) for (const [pkg, bin] of [['@iwsdk/cli', { iwsdk: 'bin/iwsdk.js' }], ['@iwsdk/reference', { 'iwsdk-reference': 'dist/cli.js' }]]) {
    const script = join(root, 'node_modules', pkg, Object.values(bin)[0]);
    mkdirSync(join(script, '..'), { recursive: true });
    writeFileSync(script, '');
    writeFileSync(join(root, 'node_modules', pkg, 'package.json'), JSON.stringify({ name: pkg, bin }));
  }
  return root;
}
const config = root => JSON.parse(readFileSync(join(root, MCP_FILE), 'utf8'));

test('init registers the installed IWSDK servers for Antigravity and keeps the file out of Git', () => {
  const root = project();
  assert.equal(mcpStatus(root), 'missing');
  install(root);
  const { mcpServers } = config(root);
  assert.deepEqual(Object.keys(mcpServers), ['iwsdk-runtime', 'iwsdk-reference'], 'metavr is not installed here');
  assert.deepEqual(mcpServers['iwsdk-runtime'], { command: 'node', args: [join(root, 'node_modules/@iwsdk/cli/bin/iwsdk.js'), 'mcp', 'stdio'], cwd: root });
  const ignored = readFileSync(join(root, '.gitignore'), 'utf8').split('\n');
  for (const line of [MCP_FILE, 'HANDOFF.md', '.iwsdk-agent-kit-backups/']) assert.ok(ignored.includes(line), line);
  // Antigravity silently drops a rule whose frontmatter or trigger is wrong.
  assert.match(readFileSync(join(root, RULE_FILE), 'utf8'), /^---\ntrigger: always_on\n/);
  assert.equal(mcpStatus(root), 'ok');
  assert.ok(install(root).every(x => x.action === 'unchanged'));
  rmSync(root, { recursive: true, force: true });
});

test('init keeps other servers and the user\'s settings, and leaves a broken file alone', () => {
  const root = project();
  mkdirSync(join(root, '.agents'));
  writeFileSync(join(root, MCP_FILE), JSON.stringify({ note: 1, mcpServers: { mine: { command: 'x' }, 'iwsdk-runtime': { command: 'old', disabled: true } } }));
  install(root);
  const after = config(root);
  assert.equal(after.note, 1);
  assert.deepEqual(after.mcpServers.mine, { command: 'x' });
  assert.equal(after.mcpServers['iwsdk-runtime'].command, 'node');
  assert.equal(after.mcpServers['iwsdk-runtime'].disabled, true);
  writeFileSync(join(root, MCP_FILE), '{ broken');
  assert.ok(install(root).some(x => x.action === 'conflict' && x.path.endsWith('mcp_config.json')));
  assert.equal(readFileSync(join(root, MCP_FILE), 'utf8'), '{ broken');
  rmSync(root, { recursive: true, force: true });
});

test('a committed config never gets this machine\'s paths', () => {
  const root = project();
  const git = (...args) => spawnSync('git', args, { cwd: root });
  mkdirSync(join(root, '.agents'));
  writeFileSync(join(root, MCP_FILE), '{"mcpServers":{}}');
  git('init', '-q'); git('add', MCP_FILE);
  install(root);
  assert.equal(readFileSync(join(root, MCP_FILE), 'utf8'), '{"mcpServers":{}}');
  assert.ok(!readFileSync(join(root, '.gitignore'), 'utf8').includes(MCP_FILE));
  rmSync(root, { recursive: true, force: true });
});

test('without IWSDK installed, init writes no config and doctor says nothing', () => {
  const root = project({ installed: false });
  install(root);
  assert.equal(existsSync(join(root, MCP_FILE)), false);
  assert.equal(mcpStatus(root), null);
  rmSync(root, { recursive: true, force: true });
});

test('doctor warns about a moved project, and about missing setup only inside Antigravity', () => {
  const root = project(), warnings = dir => doctorWarnings(inspectProject(dir)).join('\n');
  assert.doesNotMatch(warnings(root), /Antigravity/, 'other tools are not nagged');
  process.env.ANTIGRAVITY_AGENT = '1';
  try {
    assert.match(warnings(root), /mcp_config\.json is missing them/);
    assert.match(warnings(root), /agents sync --tools codex/);
  } finally { delete process.env.ANTIGRAVITY_AGENT; }
  install(root);
  const moved = root + '-moved';
  cpSync(root, moved, { recursive: true });
  assert.equal(mcpStatus(moved), 'stale');
  assert.match(warnings(moved), /points to another folder/);
  install(moved);
  assert.equal(mcpStatus(moved), 'ok');
  for (const dir of [root, moved]) rmSync(dir, { recursive: true, force: true });
});
