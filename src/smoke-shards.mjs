// Run a project's runtime smoke suite as N parallel, time-balanced shards, each against its own emulator.
//
//   npm run runtime -- shards                     # 2 shards, whole suite
//   npm run runtime -- shards --shards=3 --tier=core
//   npm run runtime -- shards --keep-up           # leave the extra runtimes up for the next run
//
// Shard 1 runs in this checkout against its running managed runtime (start it first). Every other shard runs in a
// persistent sibling worktree (`../<repo>-smoke-shard-<i>`, reused between runs) with its own workspace-scoped runtime
// (IWSDK_RUNTIME_SCOPE=workspace) on its own port. Before each run that worktree is reset to this checkout's HEAD plus
// its uncommitted and untracked (not ignored) files, so every shard tests exactly what is here. Shards split the suite
// by the timing history (smoke-suite.mjs `shardOf`), copied to every worktree so all agree on the split. Remaining
// arguments (--tier, --only, --from, --reuse-prepare) pass through to every shard.
//
// Configure in iwsdk-agent-kit.config.json:
//   "verification": { "smokeShards": {
//     "portEnv": "MY_DEV_PORT",          // required: the env var your vite.config reads for server.port
//     "npmScript": "test:runtime",       // the guarded suite command (runs smoke-suite.mjs's runSuite)
//     "suite": "scripts/test-runtime.mjs", // exports SUITE (for result order)
//     "linkedIgnored": ["public/licensed"], // git-ignored inputs a fresh worktree needs; symlinked, never copied
//     "firstPort": 8091 } }
//
// Safety: shard worktrees are never committed from and never removed here; only runtimes this script started are
// stopped. The emulators share one GPU: mark a frame-timing smoke (swings, flicks, throws, short touch presses) that
// fails only when sharded with `{ solo: true }` in the suite. It then runs after the parallel lanes, in shard 1, once
// the other shards' runtimes have stopped. Runtime smokes stay off while verification.runtimeSmokesEnabled is false.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordTimes, TIMES_FILE } from './smoke-suite.mjs';
import { patchGpu } from './patch-iwsdk-gpu.mjs';

// Shard worktrees run this kit's own guard with the shard as working directory; the guard protects its cwd.
const guardScript = fileURLToPath(new URL('./runtime-guard.mjs', import.meta.url));
let root = process.cwd();
let config = {};
let settings = {};

const sh = (cmd, args, options = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64e6, ...options });
  if (r.status !== 0) throw Error(`${cmd} ${args.join(' ')} failed (${r.status}): ${r.stderr || r.stdout}`);
  return r.stdout;
};
const git = (args, cwd = root) => sh('git', args, { cwd });
const sleep = s => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
const fileHash = file => existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : '';
const portFree = port => new Promise(done => { const s = createServer().once('error', () => done(false)).once('listening', () => s.close(() => done(true))).listen(port, '0.0.0.0'); });
const workspaceEnv = port => ({ ...process.env, IWSDK_RUNTIME_SCOPE: 'workspace', [settings.portEnv]: String(port), IWSDK_DEV_PORT: String(port) });
const guard = (cwd, env, ...args) => spawnSync(process.execPath, [guardScript, ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64e6 }).stdout ?? '';
const serverRecorded = (cwd, env) => { try { return Boolean(JSON.parse(guard(cwd, env, 'status')).server); } catch { return false; } };
/** browserCommandReady and the port the runtime really serves (Vite may move to the next free port). */
function devStatus(cwd, env) {
  const text = guard(cwd, env, 'dev', 'status');
  return { ready: /"browserCommandReady":\s*true/.test(text), port: Number(text.match(/"localUrl":\s*"https?:\/\/[^:/]+:(\d+)/)?.[1] ?? 0) };
}

/** Reset a shard worktree to HEAD plus this checkout's uncommitted and untracked files; link ignored inputs. */
function syncWorktree(dir) {
  const head = git(['rev-parse', 'HEAD']).trim();
  if (!existsSync(dir)) git(['worktree', 'add', '--detach', dir, head]);
  git(['checkout', '--detach', '--force', head], dir);
  git(['clean', '-fd', '--quiet'], dir); // untracked but not ignored only: node_modules, runtime state and links stay
  for (const file of git(['ls-files', '-z', '--modified', '--others', '--exclude-standard']).split('\0').filter(Boolean)) {
    if (!existsSync(join(root, file))) continue;
    mkdirSync(dirname(join(dir, file)), { recursive: true }); copyFileSync(join(root, file), join(dir, file));
  }
  for (const file of git(['ls-files', '-z', '--deleted']).split('\0').filter(Boolean)) rmSync(join(dir, file), { force: true });
  for (const path of settings.linkedIgnored) {
    if (existsSync(join(root, path)) && !existsSync(join(dir, path))) { mkdirSync(dirname(join(dir, path)), { recursive: true }); symlinkSync(join(root, path), join(dir, path)); }
  }
  // Own dependencies (a symlinked node_modules breaks Vite's fs rules); reinstall only when the lockfile changes.
  const lock = fileHash(join(dir, 'package-lock.json')); const stamp = join(dir, 'node_modules', '.smoke-shard-lock');
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== lock) {
    console.log(`[shard] npm ci in ${dir}`);
    sh('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    // Headless Linux falls back to a software renderer without the known GL-EGL patch (runtime patch-gpu); the patch
    // changes only the exact line it knows, and the guarded suite still refuses software rendering.
    console.log(`[shard] patch-gpu: ${patchGpu(dir).message}`);
    writeFileSync(stamp, lock);
  }
  if (existsSync(join(root, TIMES_FILE))) { mkdirSync(join(dir, dirname(TIMES_FILE)), { recursive: true }); copyFileSync(join(root, TIMES_FILE), join(dir, TIMES_FILE)); }
}

export async function main(argv = process.argv.slice(2)) {
  root = process.cwd();
  try { config = JSON.parse(readFileSync(join(root, 'iwsdk-agent-kit.config.json'), 'utf8')); } catch { config = {}; }
  settings = { npmScript: 'test:runtime', suite: 'scripts/test-runtime.mjs', linkedIgnored: [], firstPort: 8091, ...(config.verification?.smokeShards ?? {}) };
  const shards = Number(argv.find(a => a.startsWith('--shards='))?.slice(9) ?? 2);
  const keepUp = argv.includes('--keep-up');
  const passthrough = argv.filter(a => !a.startsWith('--shards=') && a !== '--keep-up');
  if (!(Number.isInteger(shards) && shards >= 2 && shards <= 4)) throw Error('--shards must be 2..4');
  if (!settings.portEnv) throw Error('set verification.smokeShards.portEnv in iwsdk-agent-kit.config.json to the env var your Vite config reads for server.port');
  if (config.verification?.runtimeSmokesEnabled === false) throw Error('runtime smokes are paused (verification.runtimeSmokesEnabled is false)');
  if (!serverRecorded(root, process.env) || !devStatus(root, process.env).ready) throw Error('start this checkout\'s runtime first (npm run runtime -- dev up) and wait for browserCommandReady');

  const lanes = [{ index: 1, cwd: root, env: process.env, started: false, port: devStatus(root, process.env).port }];
  let port = settings.firstPort;
  for (let i = 2; i <= shards; i++) {
    const dir = resolve(root, '..', `${basename(root)}-smoke-shard-${i}`);
    console.log(`[shard ${i}] syncing ${dir}`);
    syncWorktree(dir);
    let env = workspaceEnv(port); let started = false;
    if (!serverRecorded(dir, env)) {
      while (!(await portFree(port))) port++;
      env = workspaceEnv(port);
      console.log(`[shard ${i}] starting a workspace runtime on port ${port}`);
      sh(process.execPath, [guardScript, 'dev', 'up'], { cwd: dir, env, stdio: 'inherit' });
      started = true;
    }
    let status = devStatus(dir, env);
    for (let t = 0; t < 120 && !status.ready; t++) { sleep(1.5); status = devStatus(dir, env); }
    if (!status.ready) throw Error(`[shard ${i}] the runtime in ${dir} never reported browserCommandReady`);
    if (lanes.some(lane => lane.port === status.port)) throw Error(`[shard ${i}] serves port ${status.port}, which another shard uses; isolation not established`);
    lanes.push({ index: i, cwd: dir, env, started, port: status.port });
    port = Math.max(port, status.port) + 1;
  }

  const t0 = Date.now(); mkdirSync(join(root, 'artifacts', 'shards'), { recursive: true });
  // One suite invocation in a lane, its output logged to artifacts/shards/<label>.log and its summary lines relayed.
  const runLane = (lane, label, args) => new Promise(done => {
    const log = createWriteStream(join(root, 'artifacts', 'shards', `${label}.log`));
    const child = spawn('npm', ['run', '-s', settings.npmScript, '--', ...args, ...passthrough], { cwd: lane.cwd, env: lane.env });
    let partial = '';
    const relay = chunk => {
      log.write(chunk); partial += chunk;
      const lines = partial.split('\n'); partial = lines.pop();
      for (const line of lines) if (/^(=== |shard |solo|PASS  |FAIL  |\d+\/\d+ smokes)/.test(line)) console.log(`[${label}] ${line}`);
    };
    child.stdout.on('data', relay); child.stderr.on('data', relay);
    child.on('close', code => { log.end(); done(code ?? 1); });
  });
  const codes = await Promise.all(lanes.map(lane => {
    lane.results = join(lane.cwd, 'artifacts', 'shards', `shard-${lane.index}.json`);
    return runLane(lane, `shard-${lane.index}`, [`--shard=${lane.index}/${shards}`, `--results=${lane.results}`]);
  }));
  const stop = lane => { if (lane.started && !keepUp) { console.log(`[shard ${lane.index}] stopping its runtime`); spawnSync(process.execPath, [guardScript, 'dev', 'down'], { cwd: lane.cwd, env: lane.env, stdio: 'inherit' }); } };
  // Entries marked { solo: true } run afterwards in shard 1 alone: the other shards' runtimes stop first, because an
  // idle emulator page still renders.
  for (const lane of lanes.slice(1)) stop(lane);
  const soloResults = join(root, 'artifacts', 'shards', 'solo.json'); rmSync(soloResults, { force: true });
  codes.push(await runLane(lanes[0], 'solo', ['--solo', `--results=${soloResults}`]));
  stop(lanes[0]);

  let order = new Map();
  try { const { SUITE = [] } = await import(pathToFileURL(join(root, settings.suite)).href); order = new Map(SUITE.map(([name], i) => [name, i])); } catch { /* keep shard order */ }
  const read = (file, shard) => { try { return JSON.parse(readFileSync(file, 'utf8')).map(r => ({ ...r, shard })); } catch { return []; } };
  const all = [...lanes.flatMap(lane => read(lane.results, lane.index)), ...read(soloResults, 'solo')];
  all.sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
  recordTimes(all, join(root, TIMES_FILE));
  writeFileSync(join(root, 'artifacts', 'test-runtime.json'), JSON.stringify(all, null, 2) + '\n');
  console.log('\n' + all.map(r => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  (${r.seconds}s, ${r.shard === 'solo' ? 'solo' : `shard ${r.shard}`})`).join('\n'));
  const failed = all.filter(r => !r.pass).length;
  const serial = Math.round(all.reduce((t, r) => t + r.seconds, 0) / 60); const wall = Math.round((Date.now() - t0) / 60000);
  console.log(`\n${all.length - failed}/${all.length} smokes passed; ${wall} min wall clock for ${serial} min of smokes across ${shards} shards`);
  if (codes.some(c => c !== 0) && !failed) console.log('a shard exited with an error before reporting results; see artifacts/shards/shard-*.log');
  return failed || codes.some(c => c !== 0) ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; }).catch(error => { console.error(String(error?.message ?? error)); process.exitCode = 1; });
}
