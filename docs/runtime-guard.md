# IWSDK runtime guard: independent emulators and shared sessions

Use the installed runtime commands from the owning worktree:

~~~bash
npm run dev:managed
npm run runtime:status
npm run runtime:gpu
npm run runtime:smoke -- node scripts/my-smoke.mjs
npm run dev:managed:down
~~~

The default shared lease serializes cooperating processes across projects and Git worktrees for one OS user on one machine. It remains compatible with the original GateBoss guard. For independent emulators use the workspace scope described below. Both scopes record PID, operation, worktree and server ownership. IWSDK_RUNTIME_GUARD_DIR overrides the base directory (legacy GK_RUNTIME_GUARD_DIR is accepted); do not use different directories or scopes for the same runtime.

## Independent emulator workflow

IWSDK's browser-based IWER is not a machine-wide emulator. The managed CLI owns one runtime per canonical application workspace. Separate worktrees can therefore host independent managed sessions, provided their development servers have distinct ports and their MCP/CLI targets are workspace-local. See [IWSDK setup](https://iwsdk.dev/ai/getting-started.html) and [CLI workspace ownership](https://github.com/meta/immersive-web-sdk/blob/main/packages/cli/src/runtime-owner.ts).

1. Use a fresh, dedicated app worktree for each independent agent; install its locked dependencies. Do not copy or share live .iwsdk/runtime state or browser profiles. Confirm the installed SDK supports workspace-local ownership. Do not change the human's active worktree.
2. Configure a distinct unused Vite server.port with strictPort behavior in that worktree (e.g. 8082, 8083). The exact configuration depends on the project and installed SDK. IWSDK_DEV_PORT / GK_DEV_PORT are optional registry metadata only; setting them does not configure Vite. Never kill a process occupying a port; choose another port and retry. Keep temporary port overrides out of feature commits.
3. Run all lifecycle, status, GPU and smoke commands with the same workspace scope. Scope hashes the canonical working directory under the guard base so independent worktrees do not contend.

~~~bash
# From the new dedicated worktree, after configuring its unique Vite port:
export IWSDK_RUNTIME_SCOPE=workspace
npm run runtime:status
npm run dev:managed
npm run dev:managed:status
npm run runtime:smoke -- node scripts/my-smoke.mjs
npm run dev:managed:down
~~~

4. Before starting, confirm no pre-existing session in this worktree. After startup, verify the actual reported URL/port and browser command readiness, and that the MCP adapter targets this worktree. If uncertain, use the installed workspace-local CLI rather than an inherited MCP connection. Do not attach to unknown sessions. The managed dev wrapper refuses explicit --workspace overrides.
5. Stop only the runtime you started, including on failure. Report the exact workspace, port, evidence and any cleanup failures. Independent worker smoke tests do not replace combined integration evidence.

The scope is explicit to preserve compatibility with existing guarded sessions. Do not change scope while a runtime or lease is live; stop it under its original scope before migrating. Existing shared/manual sessions and physical headsets remain coordinator-controlled and use the shared scope (unset IWSDK_RUNTIME_SCOPE or set it to shared). Workspace scope is not a GPU scheduler or physical headset lock. If resources or permissions prevent isolation, report the blocker and request coordinated verification, rather than using someone else's runtime.

For a bounded wait or intentional software-rendered CI:

~~~bash
node scripts/runtime-guard.mjs run --wait-ms 120000 --require-server --gpu-check --require-hardware -- node scripts/my-smoke.mjs
node scripts/runtime-guard.mjs run --require-server --gpu-check -- node scripts/my-smoke.mjs
~~~

To enforce the lease in a cooperating smoke helper, import and call
`assertRuntimeLease()` from `./runtime-guard.mjs` before preparation or input.
Keep the lock across navigation, input and evidence collection.

If another process is using the runtime, inspect runtime:status. Never steal a
live lock. After checking the recorded PID and orphaned children, explicitly run
`npm run runtime:recover -- --approve` to recover a dead owner. A server record
is not proof of liveness; inspect dev:managed:status and actual browser targets.
Do not adopt an unguarded session or operate against another worktree.

The GPU diagnostic observes WebGL renderer and frame cadence in the managed
browser (not game-specific FPS or GPU allocation). Hardware-required mode
rejects known software renderers. On Linux only, `npm run runtime:patch-gpu`
explicitly applies the exact known GL-to-GL-EGL compatibility change for
@iwsdk/vite-plugin-dev 1.1.0-rc.2; unknown versions are left untouched.
The optional patch is not a postinstall hook; rerun after dependency reinstalls
if needed. Existing project-specific postinstall hooks remain unchanged.

The installer adds dedicated commands without replacing existing dev, test or
postinstall commands. Migrate legacy smoke entrypoints explicitly. GateBoss
has local modifications: inspect init --dry-run and reconcile diffs before
using --force-managed; existing custom code is not silently overwritten.

This is not a kernel sandbox or a cross-machine lease. Raw IWSDK commands,
unmigrated scripts and independently controlled headsets can bypass it.
The mock tests do not exercise actual IWSDK browsers, GPUs or Quest headsets.
