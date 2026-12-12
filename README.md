# IWSDK Agent Kit

A reusable, project-aware multi-agent development workflow for Meta IWSDK projects. Run **Codex**, **Claude Code**, or **OpenCode** independently. Feature workers use isolated Git worktrees, with explicit review and integration gates.

> **Experimental v0.6.0** — public GitHub-source package, not published to npm. The three CLI adapters are tested with local mock data only; authenticated model workers and Quest runtime testing have not been verified.

## Install into an existing IWSDK project

From the project root:

~~~bash
cd /path/to/your-iwsdk-project
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#main"
npx iwsdk-agent-kit doctor
npx iwsdk-agent-kit init --dry-run
npx iwsdk-agent-kit init
npx iwsdk-agent-kit doctor
npm run agents:mode
~~~

Review the preview before installing. Interactive terminals show concise diagnostics and grouped installation changes; captured output stays JSON for backward compatibility. Use `--pretty` for readable output in coding-agent sessions, `--verbose` for per-file details, or `--json` for automation. See [installation and troubleshooting](docs/installation.md) for examples, provider selection, SSH lockfiles and upgrade safety.

The installer copies the runner into `scripts/`, installs project-local agent definitions, and merges a clearly delimited managed section into `AGENTS.md` and `CLAUDE.md`. It also creates `AGENT_CONTEXT.md` if missing. Existing unmanaged agent files are preserved and reported as conflicts. It adds `agents:*` scripts to `package.json`. The installer records SHA-256 hashes for installed runner scripts in
`.iwsdk-agent-kit.manifest.json`. A clean manifest-matched script can be updated
(with a backup); locally modified or legacy scripts are **preserved as conflicts**, and no managed runner scripts are partially upgraded
instead of silently overwritten. To intentionally replace one after reviewing
the diff, run `npx iwsdk-agent-kit init --dry-run --force-managed`, then
`npx iwsdk-agent-kit init --force-managed`. Backups are written to
`.iwsdk-agent-kit-backups/`.

**Provider isolation is strict by default.** Optional `"backend": "auto"`
follows the detected coordinating CLI (Claude Code, Codex, OpenCode, or an explicit
`IWSDK_AGENT_COORDINATOR` marker for the actual harness). It refuses to guess when no harness
is detected for worker execution; `init` and `doctor` still work with unresolved auto settings, and a planned batch never silently changes provider. The kit uses the `backend` from your project's `iwsdk-agent-kit.config.json` (normally `codex`) and blocks unexpected Claude/OpenCode workers at **plan and start**, including existing batches. To switch your default, edit that config; for a one-off cross-provider run, explicitly authorize the named backend at both steps. See [provider isolation](docs/provider-isolation.md).

**Already using the kit?** Re-run the install command to update the GitHub dependency, then inspect `npx iwsdk-agent-kit init --dry-run`. The installer now **preserves locally modified runner scripts**; inspect reported conflicts and review backups before any explicit `--force-managed` migration. Do not blindly replace custom worker/sandbox code. Review the diff and commit only the intended changes.

## Solo-first execution (v0.6)

One coding session is the default, even on large tasks. Missing or false
`agentExecution.subagentsEnabled` disables plan/start/conduct (approval flags
cannot override it). Native harness subagents follow project instructions, not a sandbox.

~~~bash
npm run agents:mode
npm run agents:subagents -- enable --approve # user-approved opt-in; no model call
npm run agents:subagents -- disable          # blocks new launches, not running workers
~~~

Enable delegation explicitly before the batch examples below. Existing project
configurations are preserved, so older projects also default to solo.

## Independent IWSDK emulators and shared runtime

~~~bash
npm run dev:managed
npm run runtime:gpu
npm run runtime:smoke -- node scripts/my-smoke.mjs
npm run dev:managed:down
~~~

For independent agent testing, use a dedicated worktree, a distinct configured Vite port, and export `IWSDK_RUNTIME_SCOPE=workspace` before running all commands above. Each workspace gets its own cooperative lease. The default shared scope remains for legacy/manual workflows; never mix scopes for one runtime. Physical headsets remain exclusive. Existing dev, postinstall and test scripts are preserved. See [runtime guard](docs/runtime-guard.md) for isolation, recovery, GPU compatibility and migration details.

## Fast runtime smokes

`scripts/cli-sync.mjs` runs IWSDK CLI calls from smokes on one worker thread instead of a new process each (about 6x
faster per call, identical envelopes). `scripts/smoke-suite.mjs` runs a project's suite module and handles tiers
(`--tier=core`), time-balanced shards (`--shard=i/N`), opt-in page-preparation reuse and a per-smoke timing history.
`npm run runtime:shards` runs N shards in parallel, each in its own worktree and workspace-scoped emulator. See
[fast, reliable runtime smokes](docs/smoke-performance.md).

## Daily performance tracking

After preparing a repeatable scenario on a dedicated managed runtime, use `npm run perf:daily -- --profile <hardware-settings-id> --scenario idle --build dev --uncontended`. Import post-warmup physical Quest VrApi logs via `perf:quest`; `npm run perf:report` prints the daily history, comparable deltas and candidate changed files. Data lives in Git's common directory across worktrees. See [daily performance](docs/performance.md) for measurement limits and opt-in local scheduling.

## Use one coding CLI per batch

Copy [examples/feature-batch.json](examples/feature-batch.json) to your project, then edit the feature assignments and acceptance criteria.

```bash
npm run agents:plan -- features.json --backend codex
npm run agents:status -- example-batch
npm run agents:start -- example-batch --approve
npm run agents:collect -- example-batch
# Review changes and approve the generated review.json evidence.
npm run agents:integrate -- example-batch --approve
npm run agents:publish -- example-batch --approve
```

To use `claude` or `opencode` by default, first change `backend` in `iwsdk-agent-kit.config.json` to that provider. Set `"backend": "auto"` only when you deliberately want to follow the detected coordinating harness; the provider is pinned when the batch is planned. An unexpected provider is blocked unless the command includes `--allow-cross-provider BACKEND --approve`. The batch has a default backend, but an explicitly reviewed handoff can reassign a **stopped** feature to another CLI. Running `publish` pushes an integration branch and creates a PR; it never merges the PR.

## Optional Conductor Mode (v0.5)

Once delegation is explicitly enabled, the manual worktree workflow is available. **Conductor Mode
is disabled unless explicitly enabled in the project config and invoked
with `--approve`.** It uses the same worker runner, worktrees, provider
isolation, checkpoints, and manual integration/publishing gates.

```bash
npm run agents:plan -- features.json
npm run agents:conduct -- my-batch --approve
npm run agents:conduct-status -- my-batch
npm run agents:evidence -- my-batch
```

- Optional read-only Claude/Codex planner prioritizes **already approved**
  feature tasks; it cannot expand scope or change dependency rules.
- Existing worker model pins still select implementers; separate planner
  and verifier model pins are supported.
- Deterministic scheduling respects bounded concurrency, total worker
  launches, narrowly scoped transient retries, and per-invocation
  scheduling time. Detached workers are not killed when the supervisor pauses.
- A commit-bound acceptance ledger requires independently reviewed
  artifacts before conductor batches can be collected or integrated.
- Resume the same batch without restarting completed workers.
- **No automatic provider switching, auto-integration, auto-publishing, or
  hard monetary spending cap.** Model-based verification is advisory only.

See the [Conductor Mode guide](docs/conductor.md) for configuration,
safety limitations, evidence commands, and upgrade instructions.

## Token efficiency and usage reporting (v0.4)

New optional commands work without launching an AI worker:

```bash
npm run agents:usage -- example-batch
npm run agents:usage -- example-batch --json
npm run agents:cache-audit
npm run agents:review-prompt -- example-batch pickup
```

- **Usage:** parses locally reported token/cache metrics per provider and feature attempt. Unknown data remains `n/a`; it cannot read subscription quotas or billable cost.
- **Cache-friendly prompts:** stable role/project prefix, dynamic task details last, bounded project context and compact checkpoints.
- **Model pinning:** optionally set `workerModels` for Codex, Claude or OpenCode in `iwsdk-agent-kit.config.json`. Models are snapshotted at planning and fixed for each attempt.
- **Read-only cache audit:** identifies potential Claude settings/skill/MCP cache breakers without changing permissions or revealing endpoint values.
- **Isolated review prompts:** generates a separate, bounded review assignment for you to run in a new CLI session. It does not launch another provider or replace the normal review gates.

See the [token efficiency guide](docs/token-efficiency.md) for configuration, limitations and examples.

## Explicit quota handoffs

If Codex/Claude/OpenCode stops due to a usage limit, **there is no automatic failover**. Inspect the worker's checkpoint and any partial changes, commit reviewed partial work, then explicitly switch the stopped feature:

```bash
npm run agents:checkpoint -- example-batch pickup
npm run agents:handoff -- example-batch pickup --backend opencode --allow-cross-provider opencode --approve
npm run agents:start -- example-batch --allow-cross-provider opencode --approve
```

The kit maintains a version-controlled `AGENT_CONTEXT.md` for project facts and local per-feature checkpoints in Git's common directory. Each worker receives both in its prompt. Active work gets best-effort Git-state snapshots roughly every 60 seconds; hidden model state is not transferred.

See [handoff and upgrade guide](docs/handoff.md) and [provider isolation policy](docs/provider-isolation.md) for details and safety requirements.

## Different IWSDK presets

`doctor` inspects the installed SDK dependency, `iwsdk.config.json` when present, available scripts, TypeScript setup and Git state. It does **not** enable or disable locomotion, grabbing, physics or any other IWSDK feature. Unknown settings remain unknown. The installer selects an existing `dev`, `main` or `master` branch as its default, and the runner validates only checks defined by your project.

## Important limitations

- A clean, committed Git baseline and an existing package.json are needed.
- Feature workers currently require a package-lock.json and `npm ci`; this may run dependency lifecycle scripts.
- Worktrees isolate source files, not XR hardware, browsers, credentials or cloud services.
- Permission allowlists are not operating-system security boundaries.
- The workflow requires Linux, macOS or WSL; native Windows is not tested.
- The installer does not overwrite existing agent definition files; review reported conflicts. It backs up changed managed scripts and instructions.
- The package is not yet an npm registry release and the toolkit has not been tested with authenticated live AI workers.
- Token parsing and cache audit behavior are best-effort and CLI-version-dependent; unknown metrics are not evidence of zero usage.

See [security](docs/security.md) and [architecture](docs/architecture.md). MIT licensed.
