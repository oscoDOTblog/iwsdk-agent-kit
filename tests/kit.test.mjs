import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, readFileSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
test('doctor reports capabilities without changing them', () => {
  const dir=mkdtempSync(join(tmpdir(),'iwsdk-doctor-'));
  writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{build:'vite build'},dependencies:{'@iwsdk/core':'1.1.0'}}));
  writeFileSync(join(dir,'iwsdk.config.json'),JSON.stringify({world:{features:{physics:false,grabbing:true}}}));
  const info=inspectProject(dir);
  assert.equal(info.capabilities.grabbing,true);
  assert.equal(info.capabilities.physics,false);
  assert.equal(info.scripts.build,'vite build');
});
test('installer preserves existing agent instructions and is idempotent', () => {
  const dir=mkdtempSync(join(tmpdir(),'iwsdk-install-'));
  writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));
  writeFileSync(join(dir,'AGENTS.md'),'# My custom project rules\n');
  writeFileSync(join(dir,'CLAUDE.md'),'# Claude project rules\n');
  const preview=install(dir,{dryRun:true});
  assert.ok(preview.some(x=>x.action==='create'));
  install(dir);
  const first=readFileSync(join(dir,'AGENTS.md'),'utf8');
  assert.match(first,/My custom project rules/);
  assert.match(first,/iwsdk-agent-kit:start/);
  assert.match(first,/iwsdk-runtime skill/);
  const block=first.slice(first.indexOf('iwsdk-agent-kit:start'),first.indexOf('iwsdk-agent-kit:end'));
  assert.ok(block.length<2000,'every session loads this section, so procedures belong in skills ('+block.length+' chars)');
  for (const skills of ['.claude/skills','.agents/skills']) {
    const runtime=readFileSync(join(dir,skills,'iwsdk-runtime','SKILL.md'),'utf8');
    assert.match(runtime,/^---\nname: iwsdk-runtime\ndescription: /);
    assert.match(runtime,/IWSDK_RUNTIME_SCOPE=workspace/);
    assert.match(runtime,/iwsdk-agent-kit\/cli-sync/);
    assert.match(readFileSync(join(dir,skills,'iwsdk-handoff','SKILL.md'),'utf8'),/^---\nname: iwsdk-handoff\ndescription: /);
    assert.match(readFileSync(join(dir,skills,'iwsdk-perf','SKILL.md'),'utf8'),/npm run perf -- daily/);
  }
  assert.equal(existsSync(join(dir,'scripts')),false,'the runner stays in node_modules');
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts.runtime,'iwsdk-agent-kit runtime');
  install(dir);
  assert.equal(readFileSync(join(dir,'AGENTS.md'),'utf8'),first);
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts.agents,undefined);
});
test('CLAUDE.md that already loads AGENTS.md is not given a second copy of the kit section', () => {
  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), 'iwsdk-claude-md-'));
    writeFileSync(join(dir, 'package.json'), '{"name":"claude-md"}');
    writeFileSync(join(dir, 'AGENTS.md'), '# Project\n');
    return dir;
  };
  const sections = text => text.split('iwsdk-agent-kit:start').length - 1;
  // IWSDK 1.0+ layout: CLAUDE.md is a one-line import.
  const imported = fresh();
  writeFileSync(join(imported, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.ok(!install(imported).some(x => x.action === 'conflict'));
  assert.equal(readFileSync(join(imported, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  assert.equal(sections(readFileSync(join(imported, 'AGENTS.md'), 'utf8')), 1);
  // A section an older kit wrote next to the import is removed (and backed up), keeping the user's own lines.
  writeFileSync(join(imported, 'CLAUDE.md'), '@AGENTS.md\n\nMy Claude note\n\n<!-- iwsdk-agent-kit:start -->\nold\n<!-- iwsdk-agent-kit:end -->\n');
  const cleaned = install(imported);
  assert.ok(cleaned.some(x => x.path.endsWith('CLAUDE.md') && x.action === 'backup'));
  assert.equal(readFileSync(join(imported, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n\nMy Claude note\n');
  // Linked layout: no conflict, and the link is left as it is.
  const linked = fresh();
  symlinkSync('AGENTS.md', join(linked, 'CLAUDE.md'));
  assert.ok(!install(linked).some(x => x.action === 'conflict'));
  assert.ok(lstatSync(join(linked, 'CLAUDE.md')).isSymbolicLink());
  assert.equal(sections(readFileSync(join(linked, 'CLAUDE.md'), 'utf8')), 1);
  // A link somewhere else is still never followed.
  const elsewhere = fresh();
  writeFileSync(join(elsewhere, 'other.md'), 'keep\n');
  symlinkSync('other.md', join(elsewhere, 'CLAUDE.md'));
  assert.ok(install(elsewhere).some(x => x.path.endsWith('CLAUDE.md') && x.action === 'conflict'));
  assert.equal(readFileSync(join(elsewhere, 'other.md'), 'utf8'), 'keep\n');
  // Kit 0.6 wrote a CLAUDE.md holding only its section: it becomes the import (backed up), so Claude reads AGENTS.md.
  const only = fresh();
  writeFileSync(join(only, 'CLAUDE.md'), '<!-- iwsdk-agent-kit:start -->\nold guidance\n<!-- iwsdk-agent-kit:end -->\n');
  assert.ok(install(only).some(x => x.path.endsWith('CLAUDE.md') && x.action === 'backup'));
  assert.equal(readFileSync(join(only, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  // With the project's own lines next to it, the section is updated in place instead.
  const mixed = fresh();
  writeFileSync(join(mixed, 'CLAUDE.md'), '# Claude rules\n\n<!-- iwsdk-agent-kit:start -->\nold guidance\n<!-- iwsdk-agent-kit:end -->\n');
  install(mixed);
  assert.match(readFileSync(join(mixed, 'CLAUDE.md'), 'utf8'), /# Claude rules[\s\S]*iwsdk-runtime skill/);
  // No CLAUDE.md yet: create the same one-line import IWSDK uses.
  const missing = fresh();
  install(missing);
  assert.equal(readFileSync(join(missing, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
});
test('shards read the port env var from either spelling', async () => {
  const { portEnvFrom } = await import('../src/ports.mjs');
  assert.equal(portEnvFrom({ verification: { smokeShards: { portEnv: 'OLD' } } }), 'OLD');
  assert.equal(portEnvFrom({ verification: { portEnv: 'NEW', smokeShards: { portEnv: 'OLD' } } }), 'NEW');
  assert.equal(portEnvFrom({}), null);
});
test('the coding tool is named only when exactly one is detected', async () => {
  const { detectHarness } = await import('../src/harness.mjs');
  assert.equal(detectHarness({}), null);
  assert.equal(detectHarness({ CODEX_THREAD_ID: 't1' }), 'codex');
  assert.equal(detectHarness({ CLAUDECODE: '1' }), 'claude');
  assert.equal(detectHarness({ ANTIGRAVITY_AGENT: '1' }), 'antigravity');
  assert.equal(detectHarness({ CLAUDECODE: '0', OPENCODE: '1' }), 'opencode');
  assert.equal(detectHarness({ CLAUDECODE: '1', CODEX_THREAD_ID: 't1' }), null);
});
