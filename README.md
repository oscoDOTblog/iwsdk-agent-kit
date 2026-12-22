# IWSDK Agent Kit

A workflow for coding agents in [Meta IWSDK](https://iwsdk.dev) projects. One agent works on its own by default. When you enable it, the kit runs **Codex**, **Claude Code** or **OpenCode** workers in isolated Git worktrees, with review and integration gates, a guard so agents never collide on the emulator, and daily frame-rate tracking.

> **Experimental.** Installed from [GitHub release tags](https://github.com/oscoDOTblog/iwsdk-agent-kit/tags), not the npm registry; see the [changelog](CHANGELOG.md) for the latest version. Tests use mock CLIs. Preflight checks each CLI's flags against the installed version (Claude Code 2.1.347, Codex 0.177.4 and OpenCode 1.19.6 pass), but runs with logged-in workers and on a Quest headset have not been verified.

## Quick start

From your IWSDK project's root:

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0"
npx iwsdk-agent-kit init --dry-run   # preview; writes nothing
npx iwsdk-agent-kit init
npx iwsdk-agent-kit doctor
```

`init` adds:

- A short section in `AGENTS.md`. CLAUDE.md gets a one-line `@AGENTS.md` import, unless it already loads AGENTS.md.
- Two skills, `iwsdk-runtime` and `iwsdk-perf`, in `.claude/skills/` and `.agents/skills/`. Agents load them only when they need them.
- A `feature-engineer` agent definition for each CLI, `AGENT_CONTEXT.md` for shared project facts, and `iwsdk-agent-kit.config.json`.
- Three npm aliases: `agents`, `runtime` and `perf`.

The kit itself runs from `node_modules`, so nothing is copied into your `scripts/` folder. `#semver:^0.7.0` follows the newest 0.7 release tag; see [choosing a version](docs/installation.md#choosing-a-version). Review the changes and commit them. It never overwrites your own files: it backs up anything it updates to `.iwsdk-agent-kit-backups/` and reports anything it won't touch as a conflict (exit code 2).

**Upgrading from 0.6?** Run `init --dry-run` first. It removes the copied runner scripts once it can prove you never changed them, and stops without changing anything if you did. See [installation](docs/installation.md#upgrading-from-06) and the [changelog](CHANGELOG.md).

## How it works

- **Solo first.** Agents work in the current session. Extra workers, agent teams and the conductor stay off until the user runs `npm run agents -- subagents enable --approve`.
- **Feature batches.** You describe features, the files each one owns, and acceptance criteria in a JSON file ([example](examples/feature-batch.json)). Each worker gets its own branch and worktree. Integration waits for your recorded review and the project's own checks, and publishing waits for runtime evidence when a feature needs it. `publish` opens a PR and never merges it.
- **One provider per batch.** Workers use the `backend` in your config. Using another provider needs `--allow-cross-provider BACKEND --approve` on that command, every time, and nothing switches providers automatically. See [providers and handoffs](docs/providers-and-handoffs.md).
- **Runtime guard.** One process at a time holds the lease on an emulator. Each worker gets a workspace-scoped lease, plus its own dev-server port once you set `verification.portEnv`. See [runtime guard](docs/runtime-guard.md).

## Commands

| Run | Commands | Guide |
| --- | --- | --- |
| `npx iwsdk-agent-kit` | `init`, `doctor`, `cache-audit` (experimental) | [installation](docs/installation.md) |
| `npm run agents --` | `mode`, `subagents`, `plan`, `start`, `status`, `collect`, `integrate`, `publish`, `cleanup`, `retry`, `checkpoint`, `handoff`, `usage`, `review-prompt`, `evidence`, `conduct`, `conduct-status` | [providers and handoffs](docs/providers-and-handoffs.md), [conductor](docs/conductor.md) |
| `npm run runtime --` | `dev up\|down\|restart\|status`, `status`, `gpu`, `smoke`, `run`, `shards`, `patch-gpu`, `recover` | [runtime guard](docs/runtime-guard.md), [fast smokes](docs/smoke-performance.md) |
| `npm run perf --` | `daily`, `quest`, `report` | [performance](docs/performance.md) |

`npx iwsdk-agent-kit --help` lists every flag. A typical batch:

```bash
npm run agents -- subagents enable --approve     # the user's decision
npm run agents -- plan features.json
npm run agents -- start my-batch --approve
npm run agents -- collect my-batch               # then review and fill in review.json
npm run agents -- integrate my-batch --approve
npm run agents -- publish my-batch --approve     # opens a PR; never merges
```

## Configuration

`iwsdk-agent-kit.config.json` belongs to your project once `init` creates it.

| Key | Default | Meaning |
| --- | --- | --- |
| `backend` | `codex` | Worker CLI: `codex`, `claude`, `opencode`, or `auto` to follow the coordinating session. |
| `agentExecution.subagentsEnabled` | `false` | Delegation switch. Approval flags cannot override it. |
| `baseBranch`, `maxConcurrency` | detected, `2` | Branch that batches start from, and the number of workers running at once (1 to 3). |
| `verification.portEnv` | unset | The env var your Vite config reads for `server.port`. Lets workers and smoke shards each run their own dev server. |
| `verification.workerFirstPort` | `8101` | First port tried for workers. |
| `verification.smokeShards` | | Shard settings; see [fast smokes](docs/smoke-performance.md#6-parallel-shards). |
| `workerModels`, `promptContextBudget` | CLI defaults | Model pins and context limits; see [token efficiency](docs/token-efficiency.md). |
| `conductor` | disabled | See [conductor](docs/conductor.md). |

## Limitations

- Needs a clean, committed Git baseline, a `package.json`, and a `package-lock.json`. Workers run `npm ci`, which can run dependency lifecycle scripts.
- Linux, macOS or WSL. Native Windows is not supported.
- Worktrees isolate source files, not XR hardware, browsers, credentials or cloud services. Permission allowlists and the runtime guard are cooperative, not an OS sandbox. See [security](docs/security.md).
- Token and cache reporting depend on what each CLI logs. Unknown values stay unknown.

## Docs

[Installation](docs/installation.md) · [Architecture](docs/architecture.md) · [Providers and handoffs](docs/providers-and-handoffs.md) · [Conductor](docs/conductor.md) · [Token efficiency](docs/token-efficiency.md) · [Runtime guard](docs/runtime-guard.md) · [Fast smokes](docs/smoke-performance.md) · [Performance](docs/performance.md) · [Security](docs/security.md) · [Changelog](CHANGELOG.md)

MIT licensed.
