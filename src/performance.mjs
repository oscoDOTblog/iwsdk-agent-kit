#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, renameSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertRuntimeLease, assertServerOwnership } from './runtime-guard.mjs';
import { browserScript } from './browser-script.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 15000 }).trim();
const round = n => Math.round(n * 100) / 100;
const mean = values => values.reduce((sum,n)=>sum+n,0)/values.length;
const positive = n => Number.isFinite(n) && n > 0;
const day = timestamp => timestamp.slice(0,10);
const plain = s => String(s ?? '').replace(/[\r\n|]/g,' ').slice(0,500);
export function historyDir() {
  return join(resolve(git('rev-parse','--git-common-dir')), 'agent-workflow', 'performance');
}
export function parseVrApi(log) {
  // Only VrApi FPS records; no guessed frame times from aggregated FPS.
  return log.split(/\r?\n/).filter(line => /\bVrApi\b/i.test(line))
    .flatMap(line => {
      const match = line.match(/\bFPS\s*[:=]\s*(\d+(?:\.\d+)?)/i);
      return match && positive(Number(match[1])) ? [Number(match[1])] : [];
    });
}
export function summarizeQuest(values) {
  if (values.length < 30 || !values.every(positive)) throw Error('Need at least 30 valid post-warmup VrApi FPS readings');
  return { fps: round(mean(values)), minFps: round(Math.min(...values)), samples: values.length };
}
export function summarizePage(runs) {
  if (runs.length !== 3 || runs.some(r=>!positive(r.fps)||!positive(r.p95Ms)||!positive(r.worstMs)||r.durationMs<10000||
    !Number.isInteger(r.frames)||r.frames<1||typeof r.renderer!=='string'||!r.renderer.trim()||typeof r.browser!=='string'||
    !Array.isArray(r.viewport)||r.viewport.length!==2||!r.viewport.every(positive)||!positive(r.dpr)))
    throw Error('Expected three valid 10-second browser samples');
  const key = r => JSON.stringify([r.renderer,r.software,r.browser,r.viewport,r.dpr]);
  if (runs.some(r=>key(r)!==key(runs[0]))) throw Error('Browser environment changed during capture');
  const software = runs.some(r=>r.software||/swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(r.renderer));
  return { fps: round(mean(runs.map(r=>r.fps))), minFps: round(Math.min(...runs.map(r=>r.fps))),
    worstMs: round(Math.max(...runs.map(r=>r.worstMs))),
    // Worst of three per-run p95 values, not a pooled percentile.
    worstRunP95Ms: round(Math.max(...runs.map(r=>r.p95Ms))),
    samples: runs.length, renderer: runs[0].renderer, software,
    browser: runs[0].browser, viewport: runs[0].viewport, dpr: runs[0].dpr };
}
export function comparable(a,b) {
  return !a.dirty && !b.dirty && a.uncontended && b.uncontended &&
    !a.metrics.software && !b.metrics.software &&
    JSON.stringify([a.branch,a.sdk,a.source,a.profile,a.scenario,a.build,a.protocol,a.metrics.renderer,a.metrics.browser,a.metrics.viewport,a.metrics.dpr])===
    JSON.stringify([b.branch,b.sdk,b.source,b.profile,b.scenario,b.build,b.protocol,b.metrics.renderer,b.metrics.browser,b.metrics.viewport,b.metrics.dpr]);
}
export function previousComparable(rows,current,priorDay=false) {
  return rows.filter(r=>r.id!==current.id && r.timestamp < current.timestamp &&
    (!priorDay || day(r.timestamp)<day(current.timestamp)) && comparable(r,current))
    .sort((a,b)=>b.timestamp.localeCompare(a.timestamp))[0];
}
export function readHistory(dir=historyDir()) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f=>/^sample-[a-f0-9-]+\.json$/.test(f)).map(f=>JSON.parse(readFileSync(join(dir,f),'utf8')))
    .sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
}
export function saveSample(row,dir=historyDir()) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  const final=join(dir,'sample-'+row.id+'.json'), tmp=final+'.tmp';
  if (existsSync(final)) throw Error('Duplicate sample id');
  writeFileSync(tmp,JSON.stringify(row,null,2)+'\n',{flag:'wx',mode:0o600});
  renameSync(tmp,final);
}
function codeState() {
  return { commit:git('rev-parse','HEAD'), branch:git('rev-parse','--abbrev-ref','HEAD'),
    dirty: Boolean(git('status','--porcelain')) };
}
function sdkVersion() {
  try { return JSON.parse(readFileSync('node_modules/@iwsdk/cli/package.json','utf8')).version || 'unknown'; }
  catch { return 'unknown'; }
}
function sampleBrowser() {
  const stdout=execFileSync(resolve('node_modules/.bin/iwsdk'),['browser','run',browserScript('performance-sample.mjs')],
    {encoding:'utf8',timeout:90000,maxBuffer:2e6});
  const result=JSON.parse(stdout);
  if(result.ok===false) throw Error('Browser capture failed');
  return result.data?.result ?? result.data ?? result;
}
function delta(current,baseline) {
  const diff=current.metrics.fps-baseline.metrics.fps;
  return (diff>=0?'+':'')+round(diff)+' FPS ('+(diff>=0?'+':'')+round(diff/baseline.metrics.fps*100)+'%)';
}
function changedPaths(a,b) {
  if(!/^[a-f0-9]{40,64}$/.test(a)||!/^[a-f0-9]{40,64}$/.test(b)) return 'unknown';
  try { return plain(git('diff','--name-only',a,b,'--').split('\n').filter(Boolean).slice(0,12).join(', ')) || 'none'; }
  catch { return 'commits unavailable locally'; }
}
export function report(rows,now=new Date().toISOString(),paths=changedPaths) {
  const lines=['# Daily performance — '+day(now),'','UTC dates; measurements are observations, not proof of causation.','',
    '| Date UTC | Source / scenario / profile | Branch / build | Commit | FPS | Prior day Δ | Status |',
    '| --- | --- | --- | --- | ---: | --- | --- |'];
  // Most recent observation per UTC day and protocol group, retaining raw samples.
  const daily=new Map();
  for(const row of rows) daily.set(JSON.stringify([day(row.timestamp),row.branch,row.source,row.scenario,row.profile,row.build,row.protocol]),row);
  for(const r of [...daily.values()].slice(-30)) {
    const prev=previousComparable(rows,r,true);
    const quality=r.dirty?'dirty':r.metrics.software?'software':!r.uncontended?'contention unknown':'eligible';
    lines.push('| '+day(r.timestamp)+' | '+plain([r.source,r.scenario,r.profile].join(' / '))+' | '+plain(r.branch+' / '+r.build)+' | '+r.commit.slice(0,8)+' | '+r.metrics.fps+' | '+(prev?delta(r,prev):'—')+' | '+quality+' |');
  }
  if (!rows.some(r=>day(r.timestamp)===day(now))) lines.push('','No measurements recorded today. Do not reuse yesterday’s FPS as today’s result.');
  const latestByGroup=new Map();
  for(const r of rows.filter(r=>day(r.timestamp)===day(now))) latestByGroup.set(JSON.stringify([r.branch,r.source,r.scenario,r.profile,r.build,r.protocol]),r);
  for(const r of latestByGroup.values()) {
    const prev=previousComparable(rows,r);
    lines.push('','## '+plain(r.branch+' / '+r.source+' / '+r.scenario+' / '+r.profile),'','Commit: '+r.commit+'; branch: '+plain(r.branch)+'; SDK: '+plain(r.sdk)+'; build: '+plain(r.build),
      'Metrics: '+plain(JSON.stringify(r.metrics)), 'Notes: '+(plain(r.note)||'none'));
    if(prev) lines.push('Previous comparable: '+prev.timestamp+' / '+prev.commit+' / '+delta(r,prev),
      'Candidate changed files: '+paths(prev.commit,r.commit),'Repeat under matching conditions before attributing a regression.');
    else lines.push('No comparable earlier sample.');
  }
  return lines.join('\n')+'\n';
}
function options(args) {
  const out={};
  const allowed=new Set(['--profile','--scenario','--build','--note','--log','--uncontended']);
  for(let i=0;i<args.length;i++){
    const key=args[i];
    if(!allowed.has(key)||Object.hasOwn(out,key)) throw Error('Unknown or repeated option: '+key);
    if(key==='--uncontended') out[key]=true;
    else { const value=args[++i]; if(!value||value.startsWith('--')) throw Error('Missing value for '+key); out[key]=value; }
  }
  return out;
}
export async function main([action,...args]=process.argv.slice(2)) {
  if(!action||action==='--help') { console.log('perf: daily|quest --profile NAME --scenario NAME --build dev|production [--uncontended] [--note TEXT] [--log FILE for quest] | report'); return; }
  if(action==='report'){ if(args.length) throw Error('report takes no options'); console.log(report(readHistory())); return; }
  if(!['capture','quest'].includes(action)) throw Error('Unknown action: '+action);
  const o=options(args);
  if(!o['--profile']||!o['--scenario']||!['dev','production'].includes(o['--build'])) throw Error('Require --profile, --scenario, --build dev|production');
  const before=codeState();
  let metrics;
  if(action==='capture'){
    if(o['--log']||o['--build']!=='dev') throw Error('Managed browser capture is dev-only; no --log');
    assertRuntimeLease(); assertServerOwnership(true);
    await sleep(30000);
    const runs=[];
    for(let i=0;i<3;i++) runs.push(sampleBrowser());
    metrics=summarizePage(runs);
  } else {
    if(!o['--log']) throw Error('quest requires a post-warmup, profiler-off VrApi --log file');
    metrics=summarizeQuest(parseVrApi(readFileSync(o['--log'],'utf8')));
  }
  const after=codeState();
  if(before.commit!==after.commit||before.branch!==after.branch||before.dirty!==after.dirty) throw Error('Checkout changed during measurement; repeat');
  const row={version:1,id:randomUUID(),timestamp:new Date().toISOString(),...after,sdk:sdkVersion(),
    source:action==='capture'?'browser-raf':'quest-vrapi',protocol:action==='capture'?'raf-30s-warmup-3x10s-v1':'vrapi-post-warmup-v1',
    profile:o['--profile'],scenario:o['--scenario'],build:o['--build'],uncontended:!!o['--uncontended'],
    note:o['--note']||'',metrics};
  saveSample(row);
  console.log(report(readHistory()));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{console.error('performance:',error.message);process.exitCode=1;});
}
