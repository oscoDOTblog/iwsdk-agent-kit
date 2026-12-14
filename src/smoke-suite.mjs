// Runtime smoke suite runner: the project lists its smokes, the kit runs them.
//
// A project's suite module (for example scripts/test-runtime.mjs) exports its entries and calls `runSuite` when run
// directly:
//
//   export const SUITE = [
//     // [name, prepare scripts (browser realm, in order), [smoke script, ...args], options?]
//     ['menu', ['prepare-menu.mjs'], ['smoke-menu.mjs']],
//     ['grab', ['prepare-sandbox.mjs'], ['smoke-grab.mjs'], { reusePrepare: true }],
//   ];
//   export const TIERS = { core: ['menu', 'grab'] };
//   if (isMain(import.meta.url)) runSuite({ suite: SUITE, tiers: TIERS, prepare: script => reloadAndEnterXr(script) });
//
// Import it with `import { runSuite, isMain } from 'iwsdk-agent-kit/smoke-suite'` and run the suite through the runtime
// guard (`npm run runtime -- smoke node scripts/test-runtime.mjs ...`). Arguments:
//   --only=a,b        run these smokes            --from=name    resume from a smoke
//   --tier=core       run a named tier             --shard=i/N    one of N time-balanced shards (runtime shards)
//   --reuse-prepare   skip a preparation the previous passing smoke already did, for entries with { reusePrepare: true }
//   --results=path    where to write this run's results (default artifacts/test-runtime.json)
//
// Every passing run records each smoke's duration in artifacts/test-runtime-times.json. Shards are balanced on that
// history, and it is the data for choosing tiers.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TIMES_FILE = 'artifacts/test-runtime-times.json';
export const RESULTS_FILE = 'artifacts/test-runtime.json';
/** Seconds assumed for a smoke with no recorded run. */
export const UNKNOWN_SECONDS = 60;

/** True when `moduleUrl` (pass `import.meta.url`) is the script node was started with. */
export const isMain = moduleUrl => Boolean(process.argv[1]) && moduleUrl === pathToFileURL(process.argv[1]).href;

export function readTimes(file = TIMES_FILE) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; } catch { return {}; }
}
/** Fold passing, non-reused results into the history (a failure's duration says little about the smoke). */
export function recordTimes(results, file = TIMES_FILE) {
  const times = readTimes(file);
  for (const r of results) if (r.pass && !r.reused) times[r.name] = r.seconds;
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(times, null, 2) + '\n');
  return times;
}

/**
 * Split `entries` into `count` shards of similar total time: longest first onto the lightest shard, ties by name.
 * Each shard keeps suite order. Deterministic for the same entries and history, so N processes agree on the split.
 */
export function shardOf(entries, index, count, times = {}) {
  if (!(Number.isInteger(count) && count >= 1 && Number.isInteger(index) && index >= 0 && index < count)) throw Error(`bad shard ${index + 1}/${count}`);
  const seconds = name => times[name] ?? UNKNOWN_SECONDS;
  const load = Array(count).fill(0); const owner = new Map();
  for (const [name] of [...entries].sort((a, b) => seconds(b[0]) - seconds(a[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const lightest = load.indexOf(Math.min(...load)); owner.set(name, lightest); load[lightest] += seconds(name);
  }
  return entries.filter(([name]) => owner.get(name) === index);
}

export const argValue = (argv, name) => argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/**
 * The entries one invocation runs after --tier, --only, --from and --shard (in that order). Entries marked
 * `{ solo: true }` (frame-timing-sensitive smokes that fail when another emulator shares the GPU) are left out of
 * every --shard split; --solo selects only them, for the shard driver's solo pass after the parallel lanes.
 */
export function selectEntries(suite, { tiers = {}, argv = process.argv, times = readTimes() } = {}) {
  const tier = argValue(argv, 'tier'); const only = argValue(argv, 'only')?.split(',').filter(Boolean);
  const from = argValue(argv, 'from'); const shard = argValue(argv, 'shard');
  const names = new Set(suite.map(e => e[0]));
  if (names.size !== suite.length) throw Error('suite names must be unique');
  if (tier && !tiers[tier]) throw Error(`unknown tier ${tier}; tiers: ${Object.keys(tiers).join(', ') || 'none'}`);
  for (const name of [...(only ?? []), ...(tier ? tiers[tier] : []), ...(from ? [from] : [])]) if (!names.has(name)) throw Error(`unknown smoke ${name}`);
  let started = !from;
  let entries = suite.filter(([name]) => {
    if (name === from) started = true;
    return started && (!only || only.includes(name)) && (!tier || tiers[tier].includes(name));
  });
  if (argv.includes('--solo')) entries = entries.filter(e => e[3]?.solo);
  else if (shard) entries = entries.filter(e => !e[3]?.solo);
  if (shard) {
    const [i, n] = shard.split('/').map(Number);
    if (!(Number.isInteger(i) && Number.isInteger(n) && n >= 1 && i >= 1 && i <= n)) throw Error(`--shard=${shard}: expected i/N with 1 <= i <= N`);
    entries = shardOf(entries, i - 1, n, times);
  }
  return entries;
}

/**
 * Run the selected entries one after another and report. `prepare(script)` is the project's page preparation (run a
 * browser-realm script, wait for the reloaded world, re-enter XR); it throws on failure. Returns the results and sets
 * process.exitCode.
 */
export function runSuite({ suite, tiers = {}, prepare = () => { throw Error('this suite has prepare scripts but no prepare()'); }, argv = process.argv,
  scriptsDir = 'scripts', smokeTimeoutMs = 25 * 60000, resultsFile = argValue(argv, 'results') ?? RESULTS_FILE, timesFile = TIMES_FILE, log = console.log } = {}) {
  const entries = selectEntries(suite, { tiers, argv, times: readTimes(timesFile) });
  const reuse = argv.includes('--reuse-prepare');
  const shard = argValue(argv, 'shard');
  if (shard || argv.includes('--solo')) log(`${shard ? `shard ${shard}` : 'solo'}: ${entries.map(e => e[0]).join(', ') || '(empty)'}`);
  const results = []; let prepared = null;
  for (const [name, prepares, [smoke, ...args], options = {}] of entries) {
    log(`\n=== ${name}`);
    const t0 = Date.now(); let status = 1; let prepareSeconds = 0; let reused = false;
    try {
      const key = JSON.stringify(prepares);
      // Reuse only right after a passing smoke that left the same preparation behind, and only where the entry opts in.
      if (reuse && options.reusePrepare && prepares.length && prepared === key) { reused = true; log(`(reusing the page prepared by ${prepares.join(', ')})`); }
      else for (const script of prepares) prepare(script);
      prepareSeconds = Math.round((Date.now() - t0) / 1000);
      status = spawnSync(process.execPath, [`${scriptsDir}/${smoke}`, ...args], { stdio: 'inherit', timeout: smokeTimeoutMs }).status ?? 1;
      prepared = status === 0 && prepares.length ? key : null;
    } catch (error) { log(String(error?.message ?? error)); prepared = null; }
    results.push({ name, pass: status === 0, seconds: Math.round((Date.now() - t0) / 1000), prepareSeconds, reused });
  }
  log('\n' + results.map(r => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  (${r.seconds}s${r.reused ? ', prepare reused' : r.prepareSeconds ? `, prepare ${r.prepareSeconds}s` : ''})`).join('\n'));
  const failed = results.filter(r => !r.pass).length;
  log(`\n${results.length - failed}/${results.length} smokes passed in ${Math.round(results.reduce((t, r) => t + r.seconds, 0) / 60)} min`);
  mkdirSync(dirname(resultsFile), { recursive: true }); writeFileSync(resultsFile, JSON.stringify(results, null, 2) + '\n');
  recordTimes(results, timesFile);
  process.exitCode = failed ? 1 : 0;
  return results;
}
