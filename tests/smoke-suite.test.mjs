import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordTimes, runSuite, selectEntries, shardOf } from '../src/smoke-suite.mjs';

const kitSrc = fileURLToPath(new URL('../src/', import.meta.url));
const suite = [['a', [], ['a.mjs']], ['b', ['p.mjs'], ['b.mjs']], ['c', ['p.mjs'], ['c.mjs'], { reusePrepare: true }], ['d', [], ['d.mjs']], ['e', [], ['e.mjs']]];

test('shards are time-balanced, disjoint, complete and keep suite order', () => {
  const times = { a: 100, b: 10, c: 60, d: 50, e: 40 };
  const shards = [0, 1].map(i => shardOf(suite, i, 2, times));
  assert.deepEqual(shards.flat().map(e => e[0]).sort(), ['a', 'b', 'c', 'd', 'e']);
  const totals = shards.map(s => s.reduce((t, [n]) => t + times[n], 0));
  assert.ok(Math.abs(totals[0] - totals[1]) <= 30, JSON.stringify(totals));
  for (const s of shards) assert.deepEqual(s.map(e => e[0]), [...s.map(e => e[0])].sort((x, y) => suite.findIndex(e => e[0] === x) - suite.findIndex(e => e[0] === y)));
  assert.deepEqual(shardOf(suite, 0, 2, times), shards[0], 'deterministic for the same history');
  assert.throws(() => shardOf(suite, 2, 2, times), /bad shard/);
});

test('selection applies tier, only, from and shard, and rejects unknown names', () => {
  const tiers = { core: ['a', 'c', 'e'] };
  assert.deepEqual(selectEntries(suite, { tiers, argv: ['--tier=core'], times: {} }).map(e => e[0]), ['a', 'c', 'e']);
  assert.deepEqual(selectEntries(suite, { argv: ['--only=d,b'], times: {} }).map(e => e[0]), ['b', 'd']);
  assert.deepEqual(selectEntries(suite, { argv: ['--from=c'], times: {} }).map(e => e[0]), ['c', 'd', 'e']);
  const halves = ['--shard=1/2', '--shard=2/2'].map(s => selectEntries(suite, { argv: [s], times: {} }).map(e => e[0]));
  assert.equal(halves.flat().length, suite.length);
  assert.throws(() => selectEntries(suite, { argv: ['--only=zz'], times: {} }), /unknown smoke zz/);
  assert.throws(() => selectEntries(suite, { tiers, argv: ['--tier=nightly'], times: {} }), /unknown tier/);
  assert.throws(() => selectEntries(suite, { argv: ['--shard=3/2'], times: {} }), /expected i\/N/);
});

test('solo entries stay out of every shard and run only with --solo', () => {
  const mixed = [['a', [], ['a.mjs']], ['b', [], ['b.mjs'], { solo: true }], ['c', [], ['c.mjs']], ['d', [], ['d.mjs'], { solo: true }]];
  const shards = ['--shard=1/2', '--shard=2/2'].map(s => selectEntries(mixed, { argv: [s], times: {} }).map(e => e[0]));
  assert.deepEqual(shards.flat().sort(), ['a', 'c']);
  assert.deepEqual(selectEntries(mixed, { argv: ['--solo'], times: {} }).map(e => e[0]), ['b', 'd']);
  assert.deepEqual(selectEntries(mixed, { argv: ['--solo', '--only=d,a'], times: {} }).map(e => e[0]), ['d']);
  assert.deepEqual(selectEntries(mixed, { argv: [], times: {} }).map(e => e[0]), ['a', 'b', 'c', 'd']);
});

test('runSuite reuses a preparation only after a passing smoke with the same one, and records passing times', () => {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-suite-'));
  mkdirSync(join(dir, 'scripts'));
  for (const [name, code] of [['a', 0], ['b', 0], ['c', 0], ['d', 1], ['e', 0]]) writeFileSync(join(dir, 'scripts', `${name}.mjs`), `process.exit(${code});\n`);
  const cwd = process.cwd(); process.chdir(dir);
  const prepared = []; const exit = process.exitCode;
  try {
    const results = runSuite({ suite, prepare: s => prepared.push(s), argv: ['--reuse-prepare'], log: () => {} });
    assert.deepEqual(prepared, ['p.mjs'], 'c reuses the page b prepared');
    assert.deepEqual(results.map(r => [r.name, r.pass, r.reused]), [['a', true, false], ['b', true, false], ['c', true, true], ['d', false, false], ['e', true, false]]);
    const times = JSON.parse(readFileSync('artifacts/test-runtime-times.json', 'utf8'));
    assert.deepEqual(Object.keys(times).sort(), ['a', 'b', 'e'], 'failed and reused runs do not set the history');
    assert.equal(process.exitCode, 1);
    runSuite({ suite, prepare: s => prepared.push(s), argv: ['--only=b,c'], log: () => {} });
    assert.deepEqual(prepared, ['p.mjs', 'p.mjs', 'p.mjs'], 'without --reuse-prepare every entry prepares');
  } finally { process.chdir(cwd); process.exitCode = exit; }
  assert.deepEqual(recordTimes([{ name: 'x', pass: true, seconds: 5 }], join(dir, 'times.json')), { x: 5 });
});

test('cli-sync answers synchronously from one worker, in order, and reports failures like execFileSync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-sync-'));
  // A stand-in for @iwsdk/cli: echoes argv as a CLI envelope, fails on "fail", counts how many times it was loaded.
  writeFileSync(join(dir, 'fake-cli.mjs'), `globalThis.loads = (globalThis.loads ?? 0) + 1;
export async function runCli(argv, io) {
  if (argv[0] === 'fail') { io.stderr.write('boom'); return 2; }
  if (argv[0] === 'slow') await new Promise(r => setTimeout(r, 30));
  io.stdout.write(JSON.stringify({ ok: true, data: { argv, loads: globalThis.loads } })); return 0;
}\n`);
  writeFileSync(join(dir, 'probe.mjs'), `import { iwsdkSync, iwsdkRun, iwsdkBatch } from ${JSON.stringify(join(kitSrc, 'cli-sync.mjs'))};
const out = [];
for (let i = 0; i < 3; i++) out.push(JSON.parse(iwsdkSync(['ecs', 'find', String(i)])).data);
let error; try { iwsdkSync(['fail']); } catch (e) { error = { status: e.status, stderr: e.stderr }; }
const run = iwsdkRun(['fail']);
const batch = iwsdkBatch([['slow', 'x'], ['fast', 'y']]).map(r => JSON.parse(r.stdout).data.argv[1]);
console.log(JSON.stringify({ out, error, run: run.status, batch }));\n`);
  const r = spawnSync(process.execPath, [join(dir, 'probe.mjs')], { encoding: 'utf8', env: { ...process.env, IWSDK_CLI_MODULE: join(dir, 'fake-cli.mjs') } });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.deepEqual(result.out.map(d => d.argv[2]), ['0', '1', '2']);
  assert.ok(result.out.every(d => d.loads === 1), 'the CLI module loads once for every call');
  assert.deepEqual(result.error, { status: 2, stderr: 'boom' });
  assert.equal(result.run, 2);
  assert.deepEqual(result.batch, ['x', 'y'], 'batch results keep request order');
});
