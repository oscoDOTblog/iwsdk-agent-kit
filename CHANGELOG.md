# Changelog

## 0.8.1

### Added

- **Antigravity.** `init` registers IWSDK's MCP servers in `.agents/mcp_config.json`, which IWSDK does not do itself, and adds a rule that points Antigravity at IWSDK's folder-level `AGENTS.md` files. `doctor` names it as the coding tool and warns when its setup is out of date. See [installation](docs/installation.md#antigravity).
- **`iwsdk-handoff` skill.** Saves unfinished work to a git-ignored `HANDOFF.md`, so another tool can pick it up, and tells that tool how to check it first.
- IWSDK 1.4 is in the tested range, so `doctor` no longer warns about it.
- CI runs the kit in a real app with a real browser, on IWSDK's `latest` and `next` releases, on every PR and weekly.

### Fixed

- On IWSDK 1.4, `runtime -- dev up` exits 1 when only the browser fails to start. The guard then said no dev server was running although one was. It now records it and says what to do.

## 0.8.0

One agent, one session. This removes the kit's machinery for running several agents in parallel, more than half of its code. 0.7.3 was never tagged, so this is also the first release with its `doctor` warning.

### Removed

- **Feature batches and workers**: `plan`, `start`, `status`, `collect`, `integrate`, `publish`, `retry`, `checkpoint`, `handoff`, `usage`, `review-prompt`, `evidence`, `subagents`, `mode` and the `agents` npm script. With them go provider isolation, the worker sandboxes and the `feature-engineer` agent definitions.
- **Conductor Mode.**
- **`cache-audit`.**

`batch` and `cache-audit` now exit 1 and say they were removed.

### Changed

- The `AGENTS.md` section that every session loads is shorter. It keeps one rule about other agents: work solo unless the user asks otherwise.
- `init` no longer creates `iwsdk-agent-kit.config.json`. Only shard settings use it.
- `doctor` shows the coding tool it runs in, and lists anything left over from batches. Its JSON report has `harness` and `batchLeftovers` instead of `providerPolicy`, `promptSettings` and `conductor`.

### Upgrading from 0.7

`^0.7.0` does not reach 0.8, so nothing changes until you install it. Finish open batches first, then see [upgrading](docs/installation.md#upgrading-from-07). `init` backs up what it removes and never deletes batch data or worktrees.

## 0.7.3

### Added

- `doctor` warns when the project's installed `@iwsdk/core` is outside the versions the kit was tested with (1.1 to 1.3). It is advisory: nothing is blocked, and the exit code stays 0. It is not a peer dependency because npm would then refuse IWSDK prereleases. The JSON report adds `sdkVersion` and `testedIwsdk`.

## 0.7.2

Fixes found by upgrading a project from 0.6.

### Changed

- **Workers may only smoke the project's own scripts.** The Claude and OpenCode worker allowlists had `npm run runtime -- smoke *`, and `smoke` launches any command, so `smoke git push` got around the default deny. They now allow `smoke node scripts/*`. Move smokes that workers run into `scripts/`. `init` updates an unedited OpenCode agent definition; if you edited yours, narrow the rule yourself.

### Fixed

- `runtime -- gpu` exits 1 on a software renderer, as its docs and the `iwsdk-runtime` skill say. 0.7.0 dropped the `--require-hardware` that the old `runtime:gpu` script passed. The flag is still accepted.
- `doctor` JSON, the default when output is captured, has a `warnings` list. The backend mismatch and other warnings only showed in the readable report.
- `--target` inside a command that `runtime smoke` or `runtime run --` launches is left to that command. The kit removed it and changed directory.
- A runtime lease taken from OpenCode is labeled `opencode` instead of `unknown`.

## 0.7.1

Fixes found by running feature workers in linked worktrees under each coding CLI.

### Fixed

- **Codex workers could not commit.** The `workspace-write` sandbox mounts every `.git` read-only, including the common Git directory a linked worktree commits through, and `--add-dir` does not lift it: `git commit` failed with `index.lock: Read-only file system`. Codex workers now run under an `iwsdk-worker` permission profile that grants writes to the worktree's own Git directory, the object store and that branch's ref and reflog directories only. Before each launch, `codex sandbox` probes those grants (no model call). Preflight checks that the profile loads.
- **OpenCode workers** run with `--standalone`, so each session stays rooted in its own worktree instead of the shared background server's checkout. A `--` now ends the flags: the prompt starts with the role file's `---` frontmatter, which OpenCode rejected as an unknown flag before the model ran. Preflight requires `--standalone`.
- The runner resolves each linked worktree's real Git directory (Git suffixes its name when one is taken) and creates the branch's reflog directory before launch.
- A delayed worker launch whose attempt a retry had already canceled failed the authorization check instead of exiting quietly. The worker now claims its attempt first.

### Docs

- `docs/smoke-performance.md` and the `iwsdk-runtime` skill: time rates against measured wall-clock spans, check durable and specific evidence, A/B a red smoke against the previous source, and wait for the XR offer after a reload.

## 0.7.0

Leaner install, fixes found by running the kit under each coding CLI, and a migration from 0.6.

### Changed

- **The kit runs from `node_modules`.** `init` no longer copies 22 runner scripts into `scripts/` or adds 31 npm scripts. The CLI has `batch`, `runtime` and `perf` command groups, and `init` adds three aliases: `npm run agents|runtime|perf -- <command>`. The hash manifest is gone.
- **Smoke helpers are package exports.** Import from `iwsdk-agent-kit/cli-sync`, `iwsdk-agent-kit/smoke-suite` and `iwsdk-agent-kit/runtime-guard` instead of `./cli-sync.mjs`.
- **The AGENTS.md section is six rules (about 320 tokens, was about 1,200).** Emulator, smoke and performance procedures moved to two skills, `iwsdk-runtime` and `iwsdk-perf`, installed in `.claude/skills/` and `.agents/skills/`.
- **CLAUDE.md is left alone when it already loads AGENTS.md** (an `@AGENTS.md` import or a link, as IWSDK 1.0+ sets it up). A new project gets that one-line import, and a CLAUDE.md holding only an old kit section is turned into it.
- `iwsdk-agent-kit.config.json` and `AGENT_CONTEXT.md` belong to the project once created. Editing them no longer makes `init` report a conflict.
- Provider-isolation errors say whether the config or the current session caused the block.

### Fixed

- Tests failed (9 of 74) when run inside Claude Code or OpenCode because they inherited the session's coordinator markers. They now start from a clean environment, and CI runs them with each marker set.
- A project whose CLAUDE.md links to AGENTS.md made `init` exit 2 on every run, and the import layout loaded the kit's section twice.
- Workers were told to verify in their own emulator but could not. The runner now sets `IWSDK_RUNTIME_SCOPE=workspace` for every worker and, with `verification.portEnv`, a dev-server port of its own. Claude and OpenCode workers may run `runtime status|dev|gpu|smoke`.
- The Linux GPU patch only ran on `@iwsdk/vite-plugin-dev` 1.1.0-rc.2 and silently did nothing on 1.1.0, 1.2.0 and 1.3.0-rc.0. It now matches the code, in any `dist/*.js` file.
- `runtime dev restart` keeps the headless, automatable defaults.

### Added

- Preflight reads each CLI's help and stops a batch before any model call if a flag the kit passes is missing.
- `doctor` flags projects that still have the 0.6 layout.
- Release tags: CI tags each new `package.json` version on `main` (`v0.7.0`, ...) once tests pass. Install with `github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0` instead of `#main`.

### Removed

- The `doctor` warning about a `git+ssh` URL in the lockfile. npm 10 fetches this public repository over HTTPS whatever the lockfile says, so it was a false alarm.

### Upgrading from 0.6

Update the dependency (`npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0"`), then run `npx iwsdk-agent-kit init --dry-run`. Copies the old manifest proves unmodified are backed up and removed, old default npm scripts are replaced, and unmodified agent definitions are updated. A customized copy, or a custom npm script that still runs one, stops the migration before it changes anything. Port your changes, then use `--force-managed`. See [installation](docs/installation.md#upgrading-from-06).

Renamed commands: `agents:<command>` is now `agents -- <command>`. `dev:managed`, `dev:managed:down`, `dev:managed:status` and `dev:managed:restart` are now `runtime -- dev up|down|status|restart`. `runtime:<command>` is now `runtime -- <command>`, and `perf:<command>` is now `perf -- <command>`. `agents:cache-audit` is now `npx iwsdk-agent-kit cache-audit`.

## 0.6.0 (2026-11-27 to 2026-12-11)

- Solo-first execution: delegation is off until explicitly enabled. The shared IWSDK runtime guard was ported in.
- Independent emulators per worktree (workspace-scoped leases) and daily FPS tracking for the emulator and Quest.
- `backend: "auto"` follows the coordinating CLI. Supported providers narrowed to Codex, Claude Code and OpenCode.
- Readable `doctor` and `init` output (`--pretty`, `--verbose`, `--json`).
- Fast runtime smokes: one CLI worker, suite tiers, time-balanced parallel shards.

## 0.5.0 and 0.5.1 (2026-11-13)

- Optional, resumable Conductor Mode with a commit-bound acceptance ledger.
- 0.5.1: customized runner scripts are protected during upgrades (hash manifest), and providers can follow the harness.

## 0.4.0 (2026-11-12)

- Token and cache usage reports, cache-friendly worker prompts, model pins, a read-only Claude cache audit and isolated review prompts.

## 0.3.0 and earlier (2026-11-09 to 2026-11-11)

- Strict provider isolation at plan, start, retry and handoff.
- Shared `AGENT_CONTEXT.md`, per-feature checkpoints and explicit cross-provider handoffs.
- The portable kit CLI, `doctor`, and the Git worktree orchestrator.
