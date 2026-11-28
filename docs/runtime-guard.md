# Shared IWSDK runtime guard

Use the installed runtime commands from the owning worktree:

~~~bash
npm run dev:managed
npm run runtime:status
npm run runtime:gpu
npm run runtime:smoke -- node scripts/my-smoke.mjs
npm run dev:managed:down
~~~

The lease serializes cooperating processes across projects and Git worktrees
for one OS user on one machine, and records PID, operation, worktree and server
ownership. The default lock directory is shared with the original GateBoss
guard. IWSDK_RUNTIME_GUARD_DIR overrides it (legacy GK_RUNTIME_GUARD_DIR
is accepted); do not use different directories for the same runtime.
IWSDK_DEV_PORT / GK_DEV_PORT are optional registry metadata, not port configuration.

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
