# Security and trust boundaries

The kit's rules are guardrails for cooperating agents, not an operating-system sandbox. Run it only with trusted dependencies and a trusted project checkout.

## What isolates what

- **Worktrees** isolate checked-out files. They do not isolate the network, credentials, headsets, browser sessions or shared services.
- **Agent instructions and command allowlists** guide agents; they are not a security boundary. The runner never turns on blanket permission bypass.
- **The runtime guard** serializes processes that use it. Raw IWSDK commands, scripts that skip it, and independently controlled headsets can bypass it. See [runtime guard](runtime-guard.md).
- **Provider isolation** controls which CLI the kit's workers launch. An agent with a terminal can still call another CLI directly. For a hard restriction, remove other providers' CLIs or credentials from the environment. See [providers and handoffs](providers-and-handoffs.md).
- **Delegation** is off by default, and the runner blocks plan, start and conduct until the project enables it, whatever approval flags are passed. Restrictions on a harness's native subagents are instructions, not a process sandbox.

## What the kit never does on its own

It never merges a PR, deploys, switches providers after a failure, bypasses approvals, resets dirty worktrees, takes over a headset, installs a scheduler or moves secrets between agents. Publishing, cleanup and cross-provider runs each need `--approve` on the command. Mocked tests do not establish that a CLI's sign-in or a headset works.

## Supply chain

Workers run `npm ci`, which can run dependency lifecycle scripts, so review lockfiles and dependencies. `runtime patch-gpu` edits one line of the installed `@iwsdk/vite-plugin-dev` and only when you run it.

## Data the kit keeps

- `AGENT_CONTEXT.md` is usually committed. Keep credentials, private transcripts and personal data out of it.
- Batch state, worker logs, checkpoints and performance history live under Git's common directory (`.git/agent-workflow/`). They stay on this machine and are never sent anywhere.
- `npm run agents -- usage --json` reports the provider, model, attempt metadata and token counts, never raw prompts. Missing CLI metrics stay unknown.
- `npx iwsdk-agent-kit cache-audit` (experimental) reads Claude settings, skills and MCP config and prints only file paths, line numbers and findings, never credentials, endpoint values or raw settings. Do not weaken permissions to chase cache hits.
- `npm run agents -- review-prompt` writes a review assignment file and does not start a model.
- Backups of files `init` changed or removed are kept in `.iwsdk-agent-kit-backups/`, which is git-ignored. Inspect changes before committing.

When you publish a template based on this kit, leave out personal absolute paths, tokens, private project files and licensed assets.
