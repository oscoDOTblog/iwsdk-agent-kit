import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { backendName, workerInvocation } from '../src/backends.mjs';
import { parseBatch } from '../src/orchestrator.mjs';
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
  assert.match(first,/IWSDK_RUNTIME_SCOPE=workspace/);
  assert.match(first,/distinct unused Vite server\.port/);
  assert.match(first,/scripts\/cli-sync\.mjs/);
  for (const name of ['cli-sync','cli-sync-worker','smoke-suite','smoke-shards']) assert.ok(existsSync(join(dir,'scripts',name+'.mjs')),name);
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts['runtime:shards'],'node scripts/smoke-shards.mjs');
  install(dir);
  assert.equal(readFileSync(join(dir,'AGENTS.md'),'utf8'),first);
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts['agents:plan'],'node scripts/agents.mjs plan');
});
test('backends are explicit and batch configuration validates', () => {
  assert.equal(backendName(),'codex');
  assert.throws(()=>backendName('bad'),/Unsupported/);
  const f={worktree:'/tmp/feature',attemptDirectory:'/tmp/logs'};
  for(const backend of ['codex','claude','opencode']) assert.ok(workerInvocation(backend,f,'/tmp/git','Implement').command);
  const batch=parseBatch({id:'sample',features:[{id:'first',description:'Build feature',owns:['src/feature/'],acceptance:['Works'],interfaces:'none',contentChanges:false,runtimeRequired:false}]});
  assert.equal(batch.backend,'codex');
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
  // No CLAUDE.md yet: create the same one-line import IWSDK uses.
  const missing = fresh();
  install(missing);
  assert.equal(readFileSync(join(missing, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
});
