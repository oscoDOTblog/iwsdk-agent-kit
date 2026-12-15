# Architecture

The kit is an npm package that a project installs as a dev dependency. Everything runs from `node_modules` through one CLI, `bin/iwsdk-agent-kit.mjs`. The project only holds files that agents read (instructions, skills, agent definitions, shared context) and its own config.

| Area | Modules | Entry point |
| --- | --- | --- |
| Install and diagnose | `install.mjs`, `doctor.mjs`, `terminal.mjs` | `init`, `doctor` |
| Feature batches | `orchestrator.mjs`, `backends.mjs`, `provider-policy.mjs`, `agent-execution-policy.mjs`, `prompt.mjs`, `handoff.mjs`, `review.mjs`, `usage.mjs`, `evidence.mjs` | `batch` (`npm run agents --`) |
| Conductor Mode | `conductor.mjs`, `conductor-config.mjs`, `conductor-ai.mjs` | `batch conduct` |
| Runtime | `runtime-guard.mjs`, `ports.mjs`, `smoke-shards.mjs`, `patch-iwsdk-gpu.mjs`, `browser-script.mjs`, plus `check-gpu-renderer.mjs` (runs in the browser) | `runtime` (`npm run runtime --`) |
| Performance | `performance.mjs`, plus `performance-sample.mjs` (runs in the browser) | `perf` (`npm run perf --`) |
| Smoke libraries | `cli-sync.mjs` (+ worker), `smoke-suite.mjs` | package exports for the project's own smokes |
| Experimental | `cache-audit.mjs` | `cache-audit` |

## Feature batches

`plan` validates a batch file, orders features by dependencies and shared ownership, and pins the provider and model choices. `start` creates a branch and worktree for each ready feature and launches a detached worker. The worker runs `npm ci` and then the chosen CLI with a fixed allowlist. It must leave clean, committed changes and a summary, and it writes a receipt. If the coordinator exits, the next command reconciles those receipts instead of launching workers again.

`collect` checks that every feature changed only the paths it owns. `integrate` merges the features into an integration worktree after a recorded review, then runs `npm ci` and whichever of the project's `typecheck`, `test`, `generator:report` and `build` scripts exist. `publish` pushes the integration branch and opens a PR, once runtime evidence is recorded for features that need it. It never merges.

Batch state, logs, checkpoints and the acceptance ledger live under Git's common directory, so every worktree sees them. Worktrees live next to the repository, under `.iwsdk-agent-worktrees/`.

Provider isolation (`provider-policy.mjs`) is checked at plan, start, retry and handoff. See [providers and handoffs](providers-and-handoffs.md). Worker prompts (`prompt.mjs`) put the role, rules and project context first and the per-feature details last, so the start of the prompt can be cached. See [token efficiency](token-efficiency.md).

## Runtime

The guard gives one process at a time a lease on an emulator: shared for the human's session and headsets, or per worktree with `IWSDK_RUNTIME_SCOPE=workspace`. The runner gives each worker a workspace lease and, when the project sets `verification.portEnv`, its own dev-server port. Browser-side scripts run through `iwsdk browser run`, which only accepts files inside the project. They are passed from the project's `node_modules`, or staged into `node_modules/.cache` when the kit is installed elsewhere. See [runtime guard](runtime-guard.md).

## What the kit does not decide

It does not prescribe an IWSDK preset or a gameplay architecture, and it never turns IWSDK features on or off. `doctor` reports what the project declares, and unknown settings stay unknown. Agents should inspect the installed SDK types and the project config before using unfamiliar APIs.
