# Installation and terminal output

You need a project with `package.json`, Node.js 22.12 or later, Git, and the IWSDK dependencies your project uses. Install and sign in to the coding CLI you plan to use separately. The kit never launches a model, and installing it does not start an emulator or headset.

## First install

```bash
cd /path/to/your-iwsdk-project
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.8.0"
npx iwsdk-agent-kit doctor --pretty
npx iwsdk-agent-kit init --dry-run --pretty
npx iwsdk-agent-kit init --pretty
```

Check the dry run before applying it, then commit the changes to `package.json`, `package-lock.json` and the installed files.

### What init writes

| File | Owner after install | On later runs |
| --- | --- | --- |
| Kit section of `AGENTS.md` (between `iwsdk-agent-kit` markers) | kit | Updated in place; your edits inside the markers are backed up |
| `CLAUDE.md` | you | Created as `@AGENTS.md` if missing; left alone if it imports or links to AGENTS.md; otherwise the kit section is merged in |
| `.claude/skills/iwsdk-*`, `.agents/skills/iwsdk-*` | kit | Updated, with a backup |
| `.agents/rules/iwsdk-folder-rules.md` | kit | Updated, with a backup |
| `.agents/mcp_config.json` | shared | IWSDK's servers are updated; your other servers and settings stay |
| `AGENT_CONTEXT.md` | you | Created once. Later versions change only the kit's own unedited wording, with a backup |
| npm scripts `runtime`, `perf` | kit | Added; an existing script with the same name is reported as a conflict |

`init` also adds `.iwsdk-agent-kit-backups/`, `.agents/mcp_config.json` and `HANDOFF.md` to `.gitignore`.

## Readable output

On a terminal, the default is a compact, colored report. Captured (non-TTY) output stays JSON, so scripts and CI keep working. Choose a format explicitly when a coding agent or a pipeline runs the command:

| Option | Behavior |
| --- | --- |
| `--pretty` | Grouped, readable output, including conflicts and warnings |
| `--verbose` | Readable output plus each file operation |
| `--json` | The complete machine-readable report or action list |
| `--no-color` | No ANSI color. `NO_COLOR` and `TERM=dumb` also turn it off |

`--json` cannot be combined with `--pretty` or `--verbose`. `doctor` summarizes the project, its declared IWSDK version, XR capabilities and the coding tool it runs in. It does not run typecheck, tests, `npm audit` or runtime smokes, so a clean diagnosis is not a passing runtime test.

Exit codes: 0 for success (doctor warnings are advisory, and are listed under `warnings` in the JSON report), 1 for errors, 2 for installer conflicts. Read the conflicts and the diff, and never treat exit code 2 as a complete upgrade.

`doctor` also warns when the installed `@iwsdk/core` is older or newer than the versions this kit was tested with (`testedIwsdk` in the kit's `package.json`). Patch releases and prereleases count as their minor version, so 1.4.0-rc.3 is 1.4. The kit always runs the project's own IWSDK, so an untested version may work fine.

## Antigravity

Antigravity already reads the root `AGENTS.md` and `.agents/skills/`. `init` adds the two things it lacks:

- **IWSDK's tools.** IWSDK registers its MCP servers for Claude Code, Codex, Cursor, Copilot and OpenCode, but not Antigravity. `init` writes them to `.agents/mcp_config.json`. The entries hold paths from your machine, so Git ignores the file. Run `init` again after a fresh clone or after moving the project; `doctor` tells you when the paths are out of date. If your project commits that file, `init` leaves it alone.
- **Folder rules.** Antigravity does not load an `AGENTS.md` below the workspace folder, and IWSDK keeps rules in `src/`, `public/scenes/` and `public/ui/`. A short always-on rule tells it to read them.

Then:

1. Run `init` after `npm install`, so that IWSDK is there to register.
2. Open the project's root folder in Antigravity and trust the workspace. Until you do, it blocks the project's MCP servers.
3. If `.agents/skills/` has no `iwsdk-dev`, IWSDK's own skills were installed for other tools only. On IWSDK 1.2 or later, run `npx iwsdk agents sync --tools codex`: Codex and Antigravity read the same folder.

This follows Antigravity's documentation. It has not been tried in Antigravity itself yet.

## Upgrading from 0.7

0.8 removed feature batches, workers, Conductor Mode and `cache-audit`. If a batch is still open, finish or collect it on 0.7 first. Then:

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.8.0"
npx iwsdk-agent-kit init --dry-run --verbose
npx iwsdk-agent-kit init --pretty
npx iwsdk-agent-kit doctor --pretty
```

`init` backs up, then removes:

- the `feature-engineer` agent definitions, if you never edited them;
- the `agents` npm script, if it is still the kit's;
- settings in `iwsdk-agent-kit.config.json` that only batches used. Shard settings stay, and the file goes if nothing is left in it;
- the kit's own unedited wording about batches in `AGENT_CONTEXT.md`.

It never deletes batch data. `doctor` lists batches it finds in `.git/agent-workflow/batches`. Their worktrees may hold work you never merged: check them with `git worktree list` before you remove any with `git worktree remove`.

## Upgrading from 0.6

Kit 0.6 copied its runner into `scripts/`, recorded hashes in `.iwsdk-agent-kit.manifest.json` and added 31 npm scripts. 0.7 and later run from `node_modules`. Upgrade straight to 0.8; the steps above apply too.

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.8.0"
npx iwsdk-agent-kit init --dry-run --verbose
npx iwsdk-agent-kit init --pretty
npx iwsdk-agent-kit doctor --pretty
```

`init` then:

- Backs up and removes each copy that the manifest proves unmodified, then removes the manifest and the `scripts/` folder if it is left empty.
- Replaces old npm scripts that still have their default values with the two aliases. Your own scripts are kept.

Nothing changes, and you get a conflict, when a copy was customized, when there is no manifest (kit 0.5 and earlier), or when one of your npm scripts still runs a copy. Port your changes, for example into a project script that calls `npx iwsdk-agent-kit`, then rerun with `--force-managed` to back up and remove the copies.

Update anything that imported the copies: `./cli-sync.mjs` becomes `iwsdk-agent-kit/cli-sync`, and the same goes for `smoke-suite` and `runtime-guard`. The [changelog](../CHANGELOG.md#upgrading-from-06) lists the renamed commands.

## Choosing a version

The kit is installed from GitHub, not the npm registry. Every version merged to `main` is tagged (`v0.8.0`, ...), and npm can follow those tags with a semver range:

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.8.0"   # newest 0.8.x
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#v0.8.0"          # exactly 0.8.0
```

`package.json` keeps the spec you chose, and `package-lock.json` pins the exact commit, so `npm ci` installs the same code everywhere. `npm update iwsdk-agent-kit` moves to the newest tag in the range. Avoid `#main`: a fresh install gets whatever `main` is that day.

The lockfile records the dependency as `git+ssh://git@github.com/...`. That is expected and needs no SSH key: for a public repository, npm 10 (which ships with Node 22) downloads the pinned commit over HTTPS.
