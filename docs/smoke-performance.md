# Fast, reliable runtime smokes

Runtime smokes drive the managed browser's emulated XR session through the IWSDK CLI. In practice most of a smoke's
time goes to overhead rather than to the app: starting processes, fixed waits and repeated page preparation. That
overhead also causes most flakiness. When a read lands late, short-lived state has already changed. The kit provides
four tools for this, plus a workflow for agents (the `iwsdk-runtime` skill).

## 1. One CLI worker instead of a process per call (`iwsdk-agent-kit/cli-sync`)

Smokes are synchronous scripts. Calling `execFileSync('./node_modules/.bin/iwsdk', ...)` for every read starts Node and
loads the CLI bundle each time: about 190 ms for an `ecs find` on a laptop, before the command runs. `iwsdkSync` keeps one
worker thread with `@iwsdk/cli`'s `runCli` loaded and blocks on it with `Atomics.wait`. The same call then takes about
30 ms and returns the identical JSON envelope.

```js
import { iwsdkSync, iwsdkRun, iwsdkBatch } from 'iwsdk-agent-kit/cli-sync';
const reply = JSON.parse(iwsdkSync(['ecs', 'find', '--input-json', JSON.stringify({ namePattern: '^Player$' })]));
const { status, stdout } = iwsdkRun(['xr', 'status']);           // spawnSync-shaped, never throws
const [a, b] = iwsdkBatch([[...argsA], [...argsB]]);              // concurrent in the worker, results in order
```

- `iwsdkSync` is a drop-in replacement for `execFileSync` on the binary. It returns stdout and throws with `.status`,
  `.stdout` and `.stderr` on a non-zero exit. Migrating a smoke means swapping the call.
- Calls that pass their own `env` still spawn a process, because the worker shares the parent's environment.
  `IWSDK_CLI_SPAWN=1` forces spawning everywhere, for an A/B comparison.
- `iwsdkBatch` only suits independent reads and finds. The page bridge serves commands one after another, so a batch
  of 8 queries saves only about 25%. XR input (sequences, poses, gamepad state) must stay in order and never belongs in
  a batch.

## 2. Fewer round trips

- Ask for every component you need in one `ecs query` (`components: ['A', 'B', 'C']`) rather than one query each.
- For checks that need many values at once, a browser-realm script (`iwsdk browser run scripts/read-x.mjs`) returns
  them in one call.
- Keep the value you read and check that value. A check that reads again can land after the state has moved on: a
  reaction that resets after 2 s, an actor who keeps walking, a line replaced by the next speaker.

## 3. Poll, don't sleep

A fixed `wait(2)` before a check costs the full 2 s every run and still fails when the state takes 2.1 s. Instead, poll
by wall clock for the state you expect, with a deadline, and return the value that passed:

```js
const reaction = poll('stunned', () => read(actor, 'ReactionState'), r => r?.state === 'Stunned', 3);
```

Keep fixed waits only where the check proves something *stays* the same, such as a door that must stay shut or a
timeout that must expire.

Two more habits keep failures fast to diagnose:
- Every failed check prints the value it saw.
- Never edit app source while smokes run, because the dev server reloads the page in the middle of the run.

When you measure a rate (frames, speed, a cooldown), divide by the wall-clock span between the samples you actually
took, not by the sample count times the nominal interval. A slow CLI read stretches each sample, and the nominal
figure then reports a rate the app never ran at.

## 3a. Check evidence that lasts

- Prefer durable evidence (a counter, a score, a saved field, an entity's state) over presentation that a later event
  replaces: a speech line, a toast, a reaction animation. The next speaker can overwrite a line before the poll reads
  it, and the smoke fails on a healthy build. If the transient value is the only evidence, read it from the component
  that holds it in the same call that triggers it, and make the app hold it long enough to be read.
- Match the specific evidence. A pattern that accepts any line of a kind, or any non-empty value, also passes when a
  different event produced it.

## 3b. New failure or old one?

Before changing code to fix a red smoke, run it against the previous source: check out the old `src/` (or stash the
change), wait for the reloaded world, run the smoke, then restore. If the old source fails the same way, the failure is
pre-existing, usually a timing assumption in the smoke itself. Fix it separately and say so in the report. Expect
aborted-request noise in the browser log around the reload; it is not an app error.

## 4. Page preparation (`iwsdk-agent-kit/smoke-suite`)

List the smokes in a suite module and let `runSuite` run them:

```js
import { isMain, runSuite } from 'iwsdk-agent-kit/smoke-suite';

export const SUITE = [
  // [name, prepare scripts (browser realm, in order), [smoke script, ...args], options?]
  ['menu', ['prepare-menu.mjs'], ['smoke-menu.mjs']],
  ['grab', ['prepare-sandbox.mjs'], ['smoke-grab.mjs']],
  ['throw', ['prepare-sandbox.mjs'], ['smoke-throw.mjs'], { reusePrepare: true }],
];
export const TIERS = { core: ['menu', 'grab'] };
if (isMain(import.meta.url)) runSuite({ suite: SUITE, tiers: TIERS, prepare: script => reloadAndEnterXr(script) });
```

- `prepare(script)` is the project's own preparation: run the browser script, wait for the reloaded world, then
  re-enter XR. Poll each of those steps; never sleep a fixed time. After a reload, wait until the page offers an XR
  session again before entering: an enter request sent while the world is still loading fails intermittently.
- With `--reuse-prepare`, an entry marked `{ reusePrepare: true }` skips a preparation that the previous smoke already
  did, but only if that smoke passed. Mark only smokes proven to pass after their sibling on the same page; most smokes
  change saved state and need a fresh page.
- Results report each smoke's preparation time. Use it to decide whether reuse is worth it.

## 5. Tiers

Choose a small core tier, about one smoke per pillar of the app, and run it on every change
(`npm run test:runtime -- --tier=core`). Run the full suite before a release or after wide changes. Every passing
run records each smoke's duration in `artifacts/test-runtime-times.json`; use that data when choosing the tier.

## 6. Parallel shards

`npm run runtime -- shards --shards=2 [--tier=...]` splits the suite into time-balanced shards and runs them at the
same time. It needs a configuration block:

```json
"verification": { "portEnv": "MY_DEV_PORT", "smokeShards": { "npmScript": "test:runtime",
  "suite": "scripts/test-runtime.mjs", "linkedIgnored": ["public/licensed-assets"], "firstPort": 8091 } }
```

- **Shard 1** uses this checkout's running runtime.
- **Each other shard** has a persistent sibling worktree, `../<repo>-smoke-shard-<i>`. Before each run the driver
  resets it to `HEAD` plus your uncommitted and untracked files, so every shard tests exactly what is in this checkout.
- **Dependencies:** each worktree installs its own locked dependencies, and reinstalls only when the lockfile changes.
  A symlinked `node_modules` breaks Vite.
- **Ignored inputs:** the git-ignored files listed in `linkedIgnored` are symlinked into each worktree, never copied.
- **Runtime:** each worktree starts its own workspace-scoped runtime (`IWSDK_RUNTIME_SCOPE=workspace`) on a free port,
  through `portEnv`. The driver confirms that each shard serves a different port, then stops only the runtimes it
  started (`--keep-up` leaves them running).
- **Results:** the driver merges results and timings back into this checkout.

The emulators share one GPU. Smokes that depend on frame timing (swings, flicks, throws, short touch presses) can fail
only when sharded. Mark them `{ solo: true }` in the suite. `--shard` splits leave them out, and after the parallel
lanes the driver stops the other shards' runtimes (an idle emulator page still renders) and runs them in shard 1 with
`--solo`. Dropped frames also swallow single taps: press until the state you expect appears (bounded,
for example 4 tries), rather than tapping a fixed number of times. Runtime smokes stay off while
`verification.runtimeSmokesEnabled` is `false`.
