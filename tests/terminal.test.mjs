import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { outputOptions, formatDoctor, formatInstall } from '../src/terminal.mjs';
import { sdkOutsideTested } from '../src/doctor.mjs';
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
test('doctor displays actual features, the coding tool and leftovers from feature batches',()=>{
  const root=fixture();
  try{
    writeFileSync(join(root,'iwsdk-agent-kit.config.json'),'{"backend":"codex"}');
    // npm records GitHub dependencies as git+ssh, but fetches public repos over HTTPS: not worth a warning.
    writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages:{'node_modules/iwsdk-agent-kit':{resolved:'git+ssh://git@github.com/example/kit.git#abc'}}}));
    const pretty=run(root,'doctor','--pretty');
    assert.equal(pretty.status,0,pretty.stderr);
    for(const text of ['IWSDK Agent Kit','1.1.0','Hand tracking','Physics','Claude Code','settings in iwsdk-agent-kit.config.json']) assert.ok(pretty.stdout.includes(text),text);
    assert.doesNotMatch(pretty.stdout,/SSH/);
    assert.doesNotMatch(pretty.stdout,/\x1b\[/);
    const raw=run(root,'doctor','--json');
    assert.equal(raw.status,0,raw.stderr);
    assert.equal(JSON.parse(raw.stdout).harness,'claude');
    assert.equal(JSON.parse(raw.stdout).warnings.length,1);
    assert.match(JSON.parse(raw.stdout).warnings[0],/^Left over from feature batches, which kit 0\.8 removed: settings in/);
    assert.deepEqual(JSON.parse(run(root,'doctor').stdout),JSON.parse(raw.stdout));
    assert.match(run(root,'doctor','--verbose').stdout,/DETAILS/);
    writeFileSync(join(root,'iwsdk-agent-kit.config.json'),'{"verification":{"portEnv":"MY_PORT"}}');
    assert.deepEqual(JSON.parse(run(root,'doctor').stdout).warnings,[]);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('init pretty preview is read-only and JSON action list is preserved',()=>{
  const root=fixture();
  try{
    const original=readFileSync(join(root,'package.json'),'utf8');
    const preview=run(root,'init','--dry-run','--pretty');
    assert.equal(preview.status,0,preview.stderr);
    assert.match(preview.stdout,/Preview complete — no files written/);
    assert.match(preview.stdout,/Agent skills\s+6 to create/);
    assert.doesNotMatch(preview.stdout,/Agent definitions/);
    assert.doesNotMatch(preview.stdout,/Old runner copies/);
    assert.equal(readFileSync(join(root,'package.json'),'utf8'),original);
    assert.equal(existsSync(join(root,'AGENTS.md')),false);
    const raw=run(root,'init','--dry-run','--json');
    assert.equal(raw.status,0,raw.stderr);
    assert.ok(JSON.parse(raw.stdout).some(a=>a.action==='create'));
    assert.match(run(root,'init','--dry-run','--verbose').stdout,/\.claude\/skills\/iwsdk-runtime\/SKILL\.md/);
    const applied=run(root,'init','--pretty');
    assert.equal(applied.status,0,applied.stderr);
    assert.match(applied.stdout,/Installation complete/);
    writeFileSync(join(root,'iwsdk-agent-kit.config.json'),'{ broken');
    const conflict=run(root,'init','--pretty');
    assert.equal(conflict.status,2,conflict.stderr);
    assert.match(conflict.stdout,/CONFLICTS/);
    assert.match(conflict.stdout,/iwsdk-agent-kit\.config\.json: Not a JSON object/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('init reports the removal of old runner copies',()=>{
  const actions=[{path:'/tmp/p/scripts/agents.mjs',action:'backup',backup:'/tmp/p/.iwsdk-agent-kit-backups/scripts/agents.mjs.abc.bak'},
    {path:'/tmp/p/scripts/agents.mjs',action:'remove'},{path:'/tmp/p/package.json',action:'update'}];
  assert.match(formatInstall(actions,'/tmp/p',{dryRun:true}),/Old runner copies\s+1 to remove/);
  assert.match(formatInstall(actions,'/tmp/p'),/1 removed/);
  assert.match(formatInstall(actions,'/tmp/p'),/Installation complete/);
});
test('capability labels use sentence case and preserve acronyms',()=>{
  const info={root:'/tmp/project',manifest:{world:{xr:{features:{handTracking:true,hitTest:true}}}},capabilities:{environmentRaycast:true,sceneUnderstanding:false,spatialUI:{}}};
  const report=formatDoctor(info);
  assert.match(report,/Enabled:  Hand tracking, Hit test, Environment raycast/);
  assert.match(report,/Disabled: Scene understanding/);
  assert.match(report,/Configured: Spatial UI/);
});
test('formatters sanitize project-controlled control characters and show conflict counts',()=>{
  const info={root:'/tmp/project\x1b[2J',manifest:{},capabilities:{},sdk:{},scripts:{}};
  assert.doesNotMatch(formatDoctor(info),/\x1b/);
  assert.match(formatDoctor(info,{color:true}),/\x1b\[/);
  const result=formatInstall([{path:'/tmp/project/scripts/file.mjs',action:'conflict',reason:'bad\x1b[2J'}],'/tmp/project',{dryRun:true});
  assert.doesNotMatch(result,/\x1b/);
  assert.match(result,/1 conflicts/);
  assert.match(result,/Preview contains conflicts/);
});
test('doctor points projects with 0.6 runner copies at the migration',()=>{
  const root=fixture();
  try{
    writeFileSync(join(root,'package.json'),JSON.stringify({name:'old',scripts:{'agents:start':'node scripts/agents.mjs start'}}));
    const pretty=run(root,'doctor','--pretty');
    assert.match(pretty.stdout,/kit 0\.6 or earlier found/);
    assert.equal(JSON.parse(run(root,'doctor','--json').stdout).legacyRunner,true);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('an IWSDK version is compared with the tested range by minor version',()=>{
  const range={min:'1.1',max:'1.3'};
  for(const v of ['1.1.0','1.1.0-rc.2','1.3.0','1.3.9']) assert.equal(sdkOutsideTested(v,range),null,v);
  for(const v of ['1.4.0','1.4.0-rc.3','1.10.0','2.0.0-alpha.1']) assert.equal(sdkOutsideTested(v,range),'newer',v);
  for(const v of ['1.0.3','0.9.0']) assert.equal(sdkOutsideTested(v,range),'older',v);
  for(const v of [null,undefined,'latest']) assert.equal(sdkOutsideTested(v,range),null,String(v));
});
test('doctor warns about an untested IWSDK, preferring the installed version, and still exits 0',()=>{
  const root=fixture();
  const declare=version=>writeFileSync(join(root,'package.json'),JSON.stringify({name:'test-project',dependencies:{'@iwsdk/core':version}}));
  const warnings=()=>{ const r=run(root,'doctor','--json'); assert.equal(r.status,0,r.stderr); return JSON.parse(r.stdout).warnings; };
  try{
    assert.deepEqual(warnings(),[]);
    declare('99.0.0'); // an exact version counts before npm install
    assert.match(warnings()[0],/^IWSDK 99\.0\.0 is newer than the versions this kit was tested with/);
    declare('^99.0.0'); // a range does not say what will be installed
    assert.deepEqual(warnings(),[]);
    mkdirSync(join(root,'node_modules/@iwsdk/core'),{recursive:true});
    writeFileSync(join(root,'node_modules/@iwsdk/core/package.json'),'{"version":"0.1.0"}');
    assert.match(warnings()[0],/^IWSDK 0\.1\.0 is older than/);
    const pretty=run(root,'doctor','--pretty');
    assert.equal(pretty.status,0,pretty.stderr);
    assert.match(pretty.stdout,/WARNINGS\n  ! IWSDK 0\.1\.0 is older than/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('doctor reports batches and scripts an older kit left, and init never deletes them',()=>{
  const root=fixture();
  try{
    spawnSync('git',['init','-q'],{cwd:root});
    const batch=join(root,'.git/agent-workflow/batches/toys');
    mkdirSync(batch,{recursive:true});
    const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
    writeFileSync(join(root,'package.json'),JSON.stringify({...pkg,scripts:{plan:'npm run agents -- plan x.json'}}));
    assert.equal(run(root,'init').status,0);
    const warnings=JSON.parse(run(root,'doctor','--json').stdout).warnings;
    assert.match(warnings.join('\n'),/removed kit command: plan/);
    assert.match(warnings.join('\n'),/1 feature batch from an older kit \(toys\)/);
    assert.ok(existsSync(batch));
  }finally{rmSync(root,{recursive:true,force:true});}
});
