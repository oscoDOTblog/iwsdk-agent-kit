# Installation and terminal output

You need a project with `package.json`, Node.js 22.12 or later, Git for the worktree workflow, and the IWSDK dependencies your project uses. Install and sign in to the coding CLI you plan to use separately. Installing the kit does not launch a model, emulator or headset.

## First install

```bash
cd /path/to/your-iwsdk-project
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0"
npx iwsdk-agent-kit doctor --pretty
npx iwsdk-agent-kit init --dry-run --pretty
npx iwsdk-agent-kit init --pretty
npm run agents -- mode
```

Check the dry run before applying it, then commit the changes to `package.json`, `package-lock.json` and the installed files. Solo mode is the default. Enabling delegation is a separate decision for the user.

### What init writes

| File | Owner after install | On later runs |
| --- | --- | --- |
| Kit section of `AGENTS.md` (between `iwsdk-agent-kit` markers) | kit | Updated in place; your edits inside the markers are backed up |
| `CLAUDE.md` | you | Created as `@AGENTS.md` if missing; left alone if it imports or links to AGENTS.md; otherwise the kit section is merged in |
| `.claude/skills/iwsdk-*`, `.agents/skills/iwsdk-*` | kit | Updated, with a backup |
| `.claude`, `.codex` and `.opencode` `feature-engineer` agent definitions | you | Updated only if unchanged since a kit release ([`templates/versions.json`](../templates/versions.json)); otherwise reported as a conflict |
| `AGENT_CONTEXT.md`, `iwsdk-agent-kit.config.json` | you | Created once, then never touched |
| npm scripts `agents`, `runtime`, `perf` | kit | Added; an existing script with the same name is reported as a conflict |

Backups go to `.iwsdk-agent-kit-backups/`, which `init` adds to `.gitignore`.

## Readable output

On a terminal, the default is a compact, colored report. Captured (non-TTY) output stays JSON, so scripts and CI keep working. Choose a format explicitly when a coding agent or a pipeline runs the command:

| Option | Behavior |
| --- | --- |
| `--pretty` | Grouped, readable output, including conflicts and warnings |
| `--verbose` | Readable output plus each file operation |
| `--json` | The complete machine-readable report or action list |
| `--no-color` | No ANSI color. `NO_COLOR` and `TERM=dumb` also turn it off |

`--json` cannot be combined with `--pretty` or `--verbose`. `doctor` summarizes the project, its declared IWSDK version, XR capabilities, the coordinator and the agent policy. It does not run typecheck, tests, `npm audit` or runtime smokes, so a clean diagnosis is not a passing runtime test.

Exit codes: 0 for success (doctor warnings are advisory, and are listed under `warnings` in the JSON report), 1 for errors, 2 for installer conflicts. Read the conflicts and the diff, and never treat exit code 2 as a complete upgrade.

`doctor` also warns when the installed `@iwsdk/core` is older or newer than the versions this kit was tested with (`testedIwsdk` in the kit's `package.json`). Patch releases and prereleases count as their minor version, so 1.4.0-rc.3 is 1.4. The kit always runs the project's own IWSDK, so an untested version may work fine.

## Upgrading from 0.6

Kit 0.6 copied its runner into `scripts/`, recorded hashes in `.iwsdk-agent-kit.manifest.json` and added 31 npm scripts. 0.7 runs from `node_modules`.

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0"
npx iwsdk-agent-kit init --dry-run --verbose
npx iwsdk-agent-kit init --pretty
npx iwsdk-agent-kit doctor --pretty
```

`init` then:

- Backs up and removes each copy that the manifest proves unmodified, then removes the manifest and the `scripts/` folder if it is left empty.
- Replaces old npm scripts that still have their default values with the three aliases. Your own scripts are kept.
- Updates agent definitions that still match what a kit release installed.

Nothing changes, and you get a conflict, when a copy was customized, when there is no manifest (kit 0.5 and earlier), or when one of your npm scripts still runs a copy. Port your changes, for example into a project script that calls `npx iwsdk-agent-kit`, then rerun with `--force-managed` to back up and remove the copies.

Update anything that imported the copies: `./cli-sync.mjs` becomes `iwsdk-agent-kit/cli-sync`, and the same goes for `smoke-suite` and `runtime-guard`. The [changelog](../CHANGELOG.md#upgrading-from-06) lists the renamed commands.

If your project's config says `"backend"` is a retired provider, replace it and remove its model pin. Stopped batches are not rewritten. Keep their worktrees and review their checkpoints before you reassign them.

## Choosing a version

The kit is installed from GitHub, not the npm registry. Every version merged to `main` is tagged (`v0.7.0`, ...), and npm can follow those tags with a semver range:

```bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#semver:^0.7.0"   # newest 0.7.x
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#v0.7.0"          # exactly 0.7.0
```

`package.json` keeps the spec you chose, and `package-lock.json` pins the exact commit, so `npm ci` installs the same code everywhere. `npm update iwsdk-agent-kit` moves to the newest tag in the range. Avoid `#main`: a fresh install gets whatever `main` is that day.

The lockfile records the dependency as `git+ssh://git@github.com/...`. That is expected and needs no SSH key: for a public repository, npm 10 (which ships with Node 22) downloads the pinned commit over HTTPS.

## Provider mismatch or unresolved auto

`init` creates a config with `"backend": "codex"` and never changes an existing one. If `doctor` shows a different active coordinator, set `backend` to the CLI you intend, or to `auto` to follow the detected session. An unresolved `auto` blocks workers, not `init` or `doctor`. See [providers and handoffs](providers-and-handoffs.md).
