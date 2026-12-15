---
name: iwsdk-runtime
description: Start, use and stop the IWSDK emulator (the managed browser) without disturbing anyone else's, and write fast, reliable runtime smokes. Use before any dev server, emulator, browser automation, runtime smoke, GPU check or shard run in an IWSDK project.
---

# IWSDK runtime

<!-- Installed by iwsdk-agent-kit. init replaces this file and keeps a backup; put project notes in AGENT_CONTEXT.md. -->

The kit's runtime guard gives one process at a time a lease on an emulator. Run every command from the worktree that owns the runtime.

## Isolation

- The default (shared) scope is one lease for this OS user on this machine. The human's session and physical headsets use it, and they are coordinator-only.
- Independent work needs its own worktree, its own dev-server port and `IWSDK_RUNTIME_SCOPE=workspace` on every command. Feature workers get the scope and, when the project configures one, the port from the runner: follow the Runtime line of the assignment.
- To set this up yourself: use a fresh worktree with its locked dependencies, and give Vite a distinct, unused `server.port` with strict port behavior, through the env var named in `verification.portEnv`. Never copy `.iwsdk/runtime` state or browser profiles, and keep port overrides out of commits.
- Never switch scope while a runtime or lease is live, adopt an unknown session, use another worktree's MCP endpoint, or restart or stop a browser you did not start. If isolation cannot be set up, report the blocker. Do not fall back to someone else's runtime.

## Commands

All of them are `npm run runtime -- <command>`.

| Command | What it does |
| --- | --- |
| `dev up`, `dev status`, `dev down` | Start, check or stop this worktree's managed dev server (headless, automatable). |
| `status` | Show who holds the lease. |
| `gpu` | Report the WebGL renderer and frame rate. Fails on software rendering. |
| `smoke COMMAND...` | Run a smoke under the lease. Needs this worktree's server and a hardware GPU. |
| `run [--wait-ms N] -- COMMAND...` | Hold the lease without the server and GPU checks. |
| `shards [--shards=N] [--tier=NAME]` | Run the suite in N worktrees at once (needs `verification.portEnv`). |
| `patch-gpu` | Linux only: make the headless browser use the GPU (ANGLE gl-egl). |
| `recover --approve` | Clear a dead owner's lease after checking for orphaned browser processes. Coordinator only. |

After `dev up`, confirm the reported URL and port and that `dev status` shows `browserCommandReady` before sending input. Stop only the runtime you started, including when something fails.

## Writing smokes

- Call the IWSDK CLI through `iwsdk-agent-kit/cli-sync` (`iwsdkSync`, `iwsdkRun`, `iwsdkBatch`). It keeps one CLI worker loaded instead of paying about 0.2 s per process.
- Read several components in one `ecs query`, or use a browser-realm script (`iwsdk browser run`) to get many values in one call.
- Poll by wall clock for the state you expect, with a deadline, and check the value you polled. A fixed sleep costs its full length every run and still fails when the state is late. Keep fixed waits only to prove that something stays the same.
- Every failed check prints the value it saw. Do not edit app source while smokes run: the dev server reloads the page mid-run.
- Check durable evidence (a counter, a score, entity state) over a speech line or toast that a later event replaces, and match the specific value, not any value of its kind. Time rates against the wall-clock span you measured.
- Before fixing a red smoke, rerun it against the previous source. If it fails there too, the failure is pre-existing: fix it separately and say so.
- List smokes in a suite module run by `runSuite` from `iwsdk-agent-kit/smoke-suite`. Run a small core tier on every change and the full suite before a release. Mark `reusePrepare` only on smokes proven to pass after a sibling on the same page, and `solo` on frame-timing smokes that fail when another emulator shares the GPU.

Full reference: `node_modules/iwsdk-agent-kit/docs/runtime-guard.md` and `docs/smoke-performance.md`.
