# IWSDK Agent Kit

Shared rules, skills and tools for coding agents in [Meta IWSDK](https://iwsdk.dev) projects. It works with **Codex**, **Claude Code**, **Antigravity** and **OpenCode**. One agent works in your current session, a guard keeps agents from colliding on the emulator, and frame rate is tracked over time.

> **Experimental.** Installed from [GitHub release tags](https://github.com/oscoDOTblog/iwsdk-agent-kit/tags), not the npm registry; see the [changelog](CHANGELOG.md) for the latest version. Runs on a Quest headset have not been verified.

## Quick start

From your IWSDK project's root:

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.8.0"
npx iwsdk-agent-kit init --dry-run   # preview; writes nothing
npx iwsdk-agent-kit init
npx iwsdk-agent-kit doctor
```

`init` adds:

- A short section in `AGENTS.md`. CLAUDE.md gets a one-line `@AGENTS.md` import, unless it already loads AGENTS.md.
- Three skills, `iwsdk-runtime`, `iwsdk-perf` and `iwsdk-handoff`, in `.claude/skills/` and `.agents/skills/`. Agents load them only when they need them.
- IWSDK's MCP servers and a small rule file for Antigravity, in `.agents/`. See [Antigravity](docs/installation.md#antigravity).
- `AGENT_CONTEXT.md` for project facts every tool should know.
- Two npm aliases: `runtime` and `perf`.

The kit itself runs from `node_modules`, so nothing is copied into your `scripts/` folder. Review the changes and commit them. `init` never overwrites your own files: it backs up anything it updates or removes to `.iwsdk-agent-kit-backups/`, and reports anything it won't touch as a conflict (exit code 2).

**Upgrading from 0.7 or 0.6?** 0.8 removed feature batches, workers and Conductor Mode. See [upgrading](docs/installation.md#upgrading-from-07).

## Switching tools mid-task

Tell the tool you are leaving to hand off, for example "I'm switching to Antigravity". It writes `HANDOFF.md` with what is done, what is broken and what comes next. Then tell the next tool "Continue from HANDOFF.md". If you are close to a usage limit, ask early: a tool that has run out can't write it. The next tool can still piece things together from Git, but it will ask you more.

## Commands

| Run | Commands | Guide |
| --- | --- | --- |
| `npx iwsdk-agent-kit` | `init`, `doctor` | [installation](docs/installation.md) |
| `npm run runtime --` | `dev up\|down\|restart\|status`, `status`, `gpu`, `smoke`, `run`, `shards`, `patch-gpu`, `recover` | [runtime guard](docs/runtime-guard.md), [fast smokes](docs/smoke-performance.md) |
| `npm run perf --` | `daily`, `quest`, `report` | [performance](docs/performance.md) |

`npx iwsdk-agent-kit --help` lists every flag.

## Configuration

Most projects need none. To run smokes in parallel shards, create `iwsdk-agent-kit.config.json`:

| Key | Meaning |
| --- | --- |
| `verification.portEnv` | The env var your Vite config reads for `server.port`, so each shard can run its own dev server. |
| `verification.smokeShards` | Shard settings; see [fast smokes](docs/smoke-performance.md#6-parallel-shards). |
| `verification.runtimeSmokesEnabled` | `false` pauses shard runs. |

## Limitations

- Needs a `package.json`. Performance history and shards also need Git.
- Linux, macOS or WSL. Native Windows is not supported.
- The runtime guard is cooperative, not an OS sandbox. See [security](docs/security.md).

## Docs

[Installation](docs/installation.md) · [Architecture](docs/architecture.md) · [Runtime guard](docs/runtime-guard.md) · [Fast smokes](docs/smoke-performance.md) · [Performance](docs/performance.md) · [Security](docs/security.md) · [Changelog](CHANGELOG.md)

MIT licensed.
