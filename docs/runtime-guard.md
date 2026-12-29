# Runtime guard: independent emulators and shared sessions

The runtime guard gives one process at a time a lease on an IWSDK emulator, so two agents never drive the same browser. Run every command from the worktree that owns the runtime:

```bash
npm run runtime -- dev up                          # managed dev server, headless and automatable
npm run runtime -- status                          # who holds the lease
npm run runtime -- gpu                             # renderer and frame rate; fails on software rendering
npm run runtime -- smoke node scripts/my-smoke.mjs # run a smoke under the lease
npm run runtime -- dev down
```

`smoke` needs this worktree's guarded dev server and a hardware GPU. `run [--require-server] [--gpu-check] [--require-hardware] [--wait-ms N] -- COMMAND` takes the lease with only the checks you ask for. A lease records the PID, operation, worktree and server owner.

## Two scopes

- **Shared (default).** One lease for this OS user on this machine, across projects and worktrees. Use it for the human's session and for physical headsets.
- **Workspace.** With `IWSDK_RUNTIME_SCOPE=workspace`, each worktree's lease is keyed by its canonical path, so independent worktrees do not wait for each other.

Keep one scope for a runtime's whole life. Stop it under its original scope before you switch. `IWSDK_RUNTIME_GUARD_DIR` moves the lease directory; use the same one for every command on a runtime.

## Independent emulators

IWSDK's browser-based emulator (IWER) is not machine-wide. The managed CLI owns one runtime per application workspace, so separate worktrees can each host one, provided their dev servers use different ports. See [IWSDK's AI setup](https://iwsdk.dev/ai/getting-started.html).

Name the env var your Vite config reads for `server.port`, so that each worktree can have its own port. `runtime shards` uses the same setting:

```json
{ "verification": { "portEnv": "MY_DEV_PORT" } }
```

```js
// vite.config: IWSDK's server.port is strict, so each worktree needs its own value.
server: { port: Number(process.env.MY_DEV_PORT ?? 8081), strictPort: true }
```

To run a second agent session next to the first:

1. Use a fresh worktree with its locked dependencies. Do not copy `.iwsdk/runtime` state or browser profiles, and do not change the human's active worktree.
2. Set a distinct, unused port through your `portEnv` variable. Never kill a process that holds a port; pick another one. Keep port overrides out of commits. `IWSDK_DEV_PORT` is only metadata in the guard's records and does not configure Vite.
3. `export IWSDK_RUNTIME_SCOPE=workspace`, then use `dev up`, `dev status`, `smoke` and `dev down` as above.
4. After `dev up`, check the reported URL and port, and that `dev status` shows `browserCommandReady`, before sending input. Make sure the MCP adapter targets this worktree; if unsure, use the worktree's own CLI. The guard refuses `--workspace` overrides on `dev` commands.
5. Stop only the runtime you started, including when something fails. Report the workspace, port, evidence and any cleanup failure. Separate smoke runs do not replace a run on the merged result.

If resources or permissions prevent isolation, report the blocker and ask the user instead of using someone else's runtime.

## Smokes that hold the lease

Run smokes through `npm run runtime -- smoke ...`. Keep them in `scripts/`: `smoke` launches whatever command it is given, so if you allowlist it in a coding tool, allow `smoke node scripts/*` and nothing broader. A smoke can check that it really holds the lease before preparing the page or sending input, and keep it through navigation, input and evidence collection:

```js
import { assertRuntimeLease } from 'iwsdk-agent-kit/runtime-guard';
assertRuntimeLease();
```

For a bounded wait, or for CI that deliberately uses software rendering:

```bash
npm run runtime -- run --wait-ms 120000 --require-server --gpu-check --require-hardware -- node scripts/my-smoke.mjs
npm run runtime -- run --require-server --gpu-check -- node scripts/my-smoke.mjs
```

## When the browser does not start

On IWSDK 1.4, `dev up` exits 1 when only the browser failed, and the dev server keeps running. The guard still records that server, so `dev down` and the other commands know about it. Fix what the output names (often `npx playwright install chromium`), then run `npx iwsdk runtime recover`.

## Recovery

If another process holds the runtime, check `npm run runtime -- status`. Never steal a live lease. If the recorded owner is dead, check for orphaned browser processes, then run `npm run runtime -- recover --approve`. A server record does not prove the server is alive, so check `dev status` and the real browser targets. Do not adopt an unguarded session or operate on another worktree.

## GPU

`npm run runtime -- gpu` reports the WebGL renderer and a 3-second frame rate in the managed browser. It does not measure game-specific FPS or GPU allocation. Like `smoke`, it exits 1 on SwiftShader, llvmpipe and other software renderers, and the error includes the renderer it found.

On Linux, `@iwsdk/vite-plugin-dev` launches its headless browser with ANGLE `gl`, which falls back to SwiftShader at about 1 fps. `npm run runtime -- patch-gpu` switches the plugin's Linux default to `gl-egl`, which works headed and headless. It changes the file only when it finds exactly one copy of the known line (checked on 1.1.0-rc.2 through 1.3.0-rc.0). `IWSDK_GPU=gpu` keeps the original. The patch is not a postinstall hook, so run it again after reinstalling dependencies. `runtime shards` applies it in each shard worktree.

## Limits

This is not a kernel sandbox or a cross-machine lease. Raw IWSDK commands, scripts that skip the guard, and independently controlled headsets can bypass it. The workspace scope is not a GPU scheduler or a headset lock. `npm test` uses a fake IWSDK CLI. CI also runs a real browser, without a GPU. Neither covers Quest headsets.
