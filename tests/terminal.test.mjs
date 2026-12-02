import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { outputOptions, formatDoctor, formatInstall, lockfileUsesSSH } from '../src/terminal.mjs';
const bin = resolve('bin/iwsdk-agent-kit.mjs');
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(),'kit-terminal-'));
  writeFileSync(join(root,'package.json'),JSON.stringify({name:'test-project',dependencies:{'@iwsdk/core':'1.1.0'}}));
  writeFileSync(join(root,'iwsdk.config.json'),JSON.stringify({world:{xr:{mode:'ar',features:{handTracking:true}},features:{grabbing:true,physics:false}},dev:{emulator:{device:'metaQuest3'}}}));
  return root;
};
const run = (root,...args) => spawnSync(process.execPath,[bin,...args,'--target',root],{
  encoding:'utf8',env:{...process.env,IWSDK_AGENT_COORDINATOR:'claude'},
});
test('output options preserve JSON for captured output and disable color when requested',()=>{
  assert.equal(outputOptions([], {isTTY:true}, {}).json,false);
  assert.equal(outputOptions([], {isTTY:false}, {}).json,true);
  assert.equal(outputOptions(['--pretty'], {isTTY:false}, {}).json,false);
  assert.equal(outputOptions(['--verbose'], {isTTY:false}, {}).verbose,true);
  assert.equal(outputOptions(['--json'], {isTTY:true}, {}).json,true);
  for(const env of [{NO_COLOR:''},{TERM:'dumb'}]) assert.equal(outputOptions([], {isTTY:true},env).color,false);
  assert.equal(outputOptions(['--no-color'],{isTTY:true},{}).color,false);
  assert.equal(outputOptions(['--pretty'],{isTTY:false},{}).color,false);
  assert.throws(()=>outputOptions(['--json','--verbose']),/cannot be combined/);
});
test('doctor displays actual features, solo policy and advisory mismatch and SSH warnings',()=>{
  const root=fixture();
  try{
    writeFileSync(join(root,'iwsdk-agent-kit.config.json'),'{"backend":"codex"}');
    writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages:{'node_modules/iwsdk-agent-kit':{resolved:'git+ssh://git@github.com/example/kit.git#abc'}}}));
    assert.equal(lockfileUsesSSH(root),true);
    const pretty=run(root,'doctor','--pretty');
    assert.equal(pretty.status,0,pretty.stderr);
    for(const text of ['IWSDK Agent Kit','1.1.0','Hand tracking','Physics','Solo','Backend mismatch: Codex vs Claude Code','Kit lockfile uses SSH']) assert.ok(pretty.stdout.includes(text),text);
    assert.doesNotMatch(pretty.stdout,/\x1b\[/);
    const raw=run(root,'doctor','--json');
    assert.equal(raw.status,0,raw.stderr);
    assert.equal(JSON.parse(raw.stdout).providerPolicy.configuredBackend,'codex');
    assert.deepEqual(JSON.parse(run(root,'doctor').stdout),JSON.parse(raw.stdout));
    assert.match(run(root,'doctor','--verbose').stdout,/DETAILS/);
    writeFileSync(join(root,'iwsdk-agent-kit.config.json'),'{"backend":"auto","agentExecution":{"subagentsEnabled":true}}');
    assert.match(run(root,'doctor','--pretty').stdout,/Delegation enabled/);
    assert.match(run(root,'doctor','--pretty').stdout,/auto → Claude Code/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('init pretty preview is read-only and JSON action list is preserved',()=>{
  const root=fixture();
  try{
    const original=readFileSync(join(root,'package.json'),'utf8');
    const preview=run(root,'init','--dry-run','--pretty');
    assert.equal(preview.status,0,preview.stderr);
    assert.match(preview.stdout,/Preview complete — no files written/);
    assert.match(preview.stdout,/Runner scripts/);
    assert.match(preview.stdout,/18 to create/);
    assert.ok(!preview.stdout.includes(root+'/scripts/'));
    assert.equal(readFileSync(join(root,'package.json'),'utf8'),original);
    assert.equal(existsSync(join(root,'scripts')),false);
    const raw=run(root,'init','--dry-run','--json');
    assert.equal(raw.status,0,raw.stderr);
    assert.ok(JSON.parse(raw.stdout).some(a=>a.action==='create'));
    assert.match(run(root,'init','--dry-run','--verbose').stdout,/scripts\/agents\.mjs/);
    const applied=run(root,'init','--pretty');
    assert.equal(applied.status,0,applied.stderr);
    assert.match(applied.stdout,/Installation complete/);
    assert.ok(existsSync(join(root,'scripts/agents.mjs')));
    writeFileSync(join(root,'scripts/agents.mjs'),'// locally modified\n');
    const conflict=run(root,'init','--pretty');
    assert.equal(conflict.status,2,conflict.stderr);
    assert.match(conflict.stdout,/CONFLICTS/);
    assert.match(conflict.stdout,/scripts\/agents\.mjs/);
    assert.doesNotMatch(conflict.stdout,/Installation complete/);
    assert.equal(readFileSync(join(root,'scripts/agents.mjs'),'utf8'),'// locally modified\n');
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('capability labels use sentence case and preserve acronyms',()=>{
  const info={root:'/tmp/project',manifest:{world:{xr:{features:{handTracking:true,hitTest:true}}}},capabilities:{environmentRaycast:true,sceneUnderstanding:false,spatialUI:{}},providerPolicy:{mode:'strict'}};
  const report=formatDoctor(info);
  assert.match(report,/Enabled:  Hand tracking, Hit test, Environment raycast/);
  assert.match(report,/Disabled: Scene understanding/);
  assert.match(report,/Configured: Spatial UI/);
});
test('formatters sanitize project-controlled control characters and show conflict counts',()=>{
  const info={root:'/tmp/project\x1b[2J',manifest:{},capabilities:{},providerPolicy:{mode:'strict'},sdk:{},scripts:{}};
  assert.doesNotMatch(formatDoctor(info),/\x1b/);
  assert.match(formatDoctor(info,{color:true}),/\x1b\[/);
  const result=formatInstall([{path:'/tmp/project/scripts/file.mjs',action:'conflict',reason:'bad\x1b[2J'}],'/tmp/project',{dryRun:true});
  assert.doesNotMatch(result,/\x1b/);
  assert.match(result,/1 conflicts/);
  assert.match(result,/Preview contains conflicts/);
});
