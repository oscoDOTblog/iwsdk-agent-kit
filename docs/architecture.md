# Architecture

The kit is an npm package that a project installs as a dev dependency. Everything runs from `node_modules` through one CLI, `bin/iwsdk-agent-kit.mjs`. The project only holds files that agents read: instructions, skills and shared context.

| Area | Modules | Entry point |
| --- | --- | --- |
| Install and diagnose | `install.mjs`, `doctor.mjs`, `terminal.mjs`, `harness.mjs`, `antigravity.mjs`, `retired.mjs` | `init`, `doctor` |
| Runtime | `runtime-guard.mjs`, `ports.mjs`, `smoke-shards.mjs`, `patch-iwsdk-gpu.mjs`, `browser-script.mjs`, plus `check-gpu-renderer.mjs` (runs in the browser) | `runtime` (`npm run runtime --`) |
| Performance | `performance.mjs`, plus `performance-sample.mjs` (runs in the browser) | `perf` (`npm run perf --`) |
| Smoke libraries | `cli-sync.mjs` (+ worker thread), `smoke-suite.mjs` | package exports for the project's own smokes |

## Install

`init` merges one marked section into `AGENTS.md`, installs the skills where each tool looks for them, registers IWSDK's MCP servers for Antigravity, and creates `AGENT_CONTEXT.md` once. `retired.mjs` lists what older versions installed, so `init` can remove copies nobody edited and `doctor` can report the rest.

## Runtime

The guard gives one process at a time a lease on an emulator: shared for the human's session and headsets, or per worktree with `IWSDK_RUNTIME_SCOPE=workspace`. Browser-side scripts run through `iwsdk browser run`, which only accepts files inside the project. They are passed from the project's `node_modules`, or staged into `node_modules/.cache` when the kit is installed elsewhere. See [runtime guard](runtime-guard.md).

## What the kit does not do

It does not start other agents or AI CLIs, prescribe an IWSDK preset or a gameplay architecture, or turn IWSDK features on or off. `doctor` reports what the project declares, and unknown settings stay unknown.
