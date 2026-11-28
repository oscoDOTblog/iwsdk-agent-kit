import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main } from '../src/orchestrator.mjs';
import { validateAgentExecutionPolicy, enforceAgentExecutionPolicy } from '../src/agent-execution-policy.mjs';

test('default-off policy rejects invalid config and approval bypass', () => {
  assert.deepEqual(validateAgentExecutionPolicy(), { subagentsEnabled: false });
  assert.throws(() => validateAgentExecutionPolicy({ subagentsEnabled: 'true' }), /boolean/);
  assert.throws(() => validateAgentExecutionPolicy({ subagentsEnabled: null }), /boolean/);
  for (const command of ['plan','start','conduct']) {
    assert.throws(() => enforceAgentExecutionPolicy({subagentsEnabled:false}, ['--approve','--allow-delegation'], command), /disabled/);
  }
});

test('runner toggle requires approval and blocks legacy batch launches', async t => {
  const root = mkdtempSync(join(tmpdir(), 'iwsdk-solo-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const git = (...args) => {
    const r = spawnSync('git',args,{cwd:root,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
  };
  git('init','-b','main'); git('config','user.name','Test'); git('config','user.email','test@example.invalid');
  const path = join(root,'iwsdk-agent-kit.config.json');
  writeFileSync(path,JSON.stringify({backend:'codex',baseBranch:'main'}));
  writeFileSync(join(root,'features.json'),JSON.stringify({id:'demo',features:[{id:'toy',description:'Test toy',owns:['toy.txt'],acceptance:['works'],interfaces:'none',contentChanges:false,runtimeRequired:false}]}));
  git('add','.'); git('commit','-m','baseline');
  for (const command of ['plan','start','conduct']) await assert.rejects(main([command,command==='plan'?'features.json':'demo','--approve','--allow-delegation'],root), /disabled/);
  await assert.rejects(main(['subagents','enable'],root), /--approve/);
  await main(['subagents','enable','--approve'],root);
  assert.equal(JSON.parse(readFileSync(path)).agentExecution.subagentsEnabled,true);
  await main(['plan','features.json'],root);
  await main(['subagents','disable'],root);
  await assert.rejects(main(['start','demo','--approve'],root), /disabled/);
  await assert.rejects(main(['conduct','demo','--approve'],root), /disabled/);
  assert.equal(JSON.parse(readFileSync(path)).backend,'codex');
});
