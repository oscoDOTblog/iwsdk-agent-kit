# Installation and terminal output

Requirements: a project with package.json, a supported Node.js version (22.12+ per kit package), Git for worktree workflows, and the IWSDK dependencies used by the project. Install and authenticate the CLI you intend to use separately. Installing the kit does not launch a model, emulator or headset.

## First install

~~~bash
cd /path/to/your-iwsdk-project
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#main"
npx iwsdk-agent-kit doctor --pretty
npx iwsdk-agent-kit init --dry-run --pretty
npx iwsdk-agent-kit init --pretty
npx iwsdk-agent-kit doctor --pretty
npm run agents:mode
~~~

Inspect the dry-run before applying it. Commit the reviewed changes to package.json, package-lock.json and installed project files. Solo mode is the default. Explicitly enabling delegation remains a separate user decision.

## Readable output

The default on a TTY is a compact report, with color when supported. In captured/non-TTY output the default remains the original JSON, preserving existing scripts and CI consumers. Choose an explicit format when invoking commands from a coding agent or a pipeline:

| Option | Behavior |
| --- | --- |
| --pretty | Grouped, human-readable output, including conflicts and warnings |
| --verbose | Readable output with additional details and individual file operations |
| --json | Original complete machine-readable report or action array |
| --no-color | Disable ANSI color; NO_COLOR and TERM=dumb also disable color |

Do not combine --json with --pretty or --verbose. No screen clearing, fake delays, or continuously redrawn spinner is used for these synchronous commands; logs remain readable and copyable.

Doctor summarizes the project, declared IWSDK version, XR capabilities, coordinator and agent policy. It does not run typecheck, test, npm audit or runtime smoke checks. A completed diagnosis is not a passing runtime test.

An illustrative preview (actual counts depend on the project):

~~~text
◆ IWSDK Agent Kit
  Installation preview — no files written

  Project: my-xr-project

CHANGES
  → Runner scripts         18 to create
  → Agent definitions       3 to create
  → Managed instructions    2 to update · 2 planned backups

SUMMARY
  21 to create · 2 to update · 2 planned backups

✓ Preview complete — no files written
  No AI workers launched.
~~~

Exit codes are unchanged: 0 for successful commands (doctor warnings are advisory), 1 for errors, 2 for installer conflicts. An installer conflict may mean preflight aborted all managed updates or that some other changes were applied while custom files were preserved; inspect the output and diff. Never treat conflicts as a successful complete upgrade.

## Provider mismatch or unresolved auto

The installer preserves existing project settings and defaults new projects to codex. If doctor shows a different active coordinator, choose the intended worker backend in iwsdk-agent-kit.config.json yourself, or set backend to auto to follow the detected harness. Strict provider isolation and solo-first policy are unchanged. Missing session detection with auto blocks worker execution, not installation. See [provider isolation](provider-isolation.md).

## SSH lockfile warning

npm may resolve a GitHub dependency to a git+ssh URL in package-lock.json even when package.json uses the github: shorthand. A working install on your machine does not prove a clean CI runner can install it. Pinning the shorthand to a commit alone does not guarantee HTTPS transport.

If you need a portable public-repository install, try an explicit HTTPS Git dependency pinned to a reviewed full commit SHA, for example:

~~~bash
npm install --save-dev "git+https://github.com/oscoDOTblog/iwsdk-agent-kit.git#<full-commit-sha>"
~~~

Replace the placeholder before running. Inspect the resulting lockfile and test npm ci in a clean environment without SSH credentials. If your npm/Git configuration still resolves SSH, review its URL rewrite rules or use an approved HTTPS tarball or registry distribution. Do not delete the entire lockfile or run npm audit fix --force merely to silence setup warnings. The kit is not currently published to npm. The terminal warning is informational; it never modifies dependency URLs or credentials.

## Upgrade

~~~bash
npm install --save-dev "github:oscoDOTblog/iwsdk-agent-kit#main"
npx iwsdk-agent-kit init --dry-run --verbose
npx iwsdk-agent-kit init --pretty
npx iwsdk-agent-kit doctor --pretty
~~~

Use your existing reviewed/pinned dependency strategy rather than switching to main inadvertently. The installer preserves custom files and manifest-mismatched scripts. Review conflicts and backups before considering --force-managed. The preview does not write files; actual backups are stored under .iwsdk-agent-kit-backups/. Machine-readable reports remain available via --json.
