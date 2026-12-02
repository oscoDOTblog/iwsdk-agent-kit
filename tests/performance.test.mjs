import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVrApi,summarizeQuest,summarizePage,comparable,previousComparable,readHistory,saveSample,report } from '../src/performance.mjs';
const sample={fps:72,p95Ms:15,worstMs:32,durationMs:10001,frames:720,renderer:'ANGLE RTX',software:false,browser:'Chromium',viewport:[1280,720],dpr:1};
const row=(id,timestamp,fps,extra={})=>({id,timestamp,commit:'a'.repeat(40),branch:'dev',source:'browser-raf',profile:'gpu-a',scenario:'idle',build:'dev',protocol:'v1',dirty:false,uncontended:true,metrics:{fps,renderer:'ANGLE RTX'},...extra});
test('page cadence and Quest readings are separately summarized',()=>{
  assert.equal(summarizePage([sample,{...sample,fps:69},sample]).fps,71);
  assert.throws(()=>summarizePage([sample,sample,{...sample,renderer:'different'}]),/changed/);
  const values=parseVrApi(Array.from({length:30},()=> '12-01 I VrApi: FPS=72.4, GPU%=80').join('\n')+'\nOther: FPS=100');
  assert.equal(summarizeQuest(values).fps,72.4);
  assert.throws(()=>summarizeQuest([72]),/30 valid/);
});
test('only equivalent uncontended clean measurements can be compared',()=>{
  const a=row('a','2026-11-30T12:00:00Z',60), b=row('b','2026-12-01T12:00:00Z',72);
  assert.equal(comparable(a,b),true);
  for(const change of [{source:'quest-vrapi'},{dirty:true},{uncontended:false},{build:'production'},{profile:'other'},{branch:'feature'},{sdk:'other'},{metrics:{fps:72,software:true,renderer:'ANGLE RTX'}}])
    assert.equal(comparable(a,{...b,...change}),false);
  assert.equal(previousComparable([a,b],b,true),a);
  assert.match(report([a,b],b.timestamp,()=> 'src/frame-cost.ts'),/\+12 FPS \(\+20%\)/);
  assert.match(report([a,b],'2026-12-02T12:00:00Z'),/No measurements recorded today/);
});
test('history appends immutable sample files and preserves earlier observations',()=>{
  const dir=mkdtempSync(join(tmpdir(),'iwsdk-perf-'));
  try {
    const a=row('a','2026-11-30T12:00:00Z',60), b=row('b','2026-12-01T12:00:00Z',72);
    saveSample(a,dir);saveSample(b,dir);
    assert.deepEqual(readHistory(dir),[a,b]);
    assert.throws(()=>saveSample(a,dir),/Duplicate/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
