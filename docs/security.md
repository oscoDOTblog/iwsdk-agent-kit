# Security and trust boundaries

The kit's rules are guardrails for cooperating agents, not an operating-system sandbox. Run it only with trusted dependencies and a trusted project checkout.

## What isolates what

- **Agent instructions** guide agents; they are not a security boundary. That includes the rule to work solo: a coding tool with a terminal can still start another one.
- **The runtime guard** serializes processes that use it. Raw IWSDK commands, scripts that skip it, and independently controlled headsets can bypass it. See [runtime guard](runtime-guard.md).
- **Shard worktrees** isolate checked-out files. They do not isolate the network, credentials, headsets or shared services.

## What the kit never does on its own

It never starts an agent or a paid model, pushes, merges, deploys, takes over a headset or installs a scheduler.

## Supply chain

`runtime shards` runs `npm ci` in each shard worktree, which can run dependency lifecycle scripts, so review lockfiles and dependencies. `runtime patch-gpu` edits one line of the installed `@iwsdk/vite-plugin-dev`, only when you run it or start shards.

## Data the kit keeps

- `HANDOFF.md` describes unfinished work and is git-ignored. `.agents/mcp_config.json` is too, because it holds paths from your machine.
- `AGENT_CONTEXT.md` is usually committed. Keep credentials, private transcripts and personal data out of it.
- Performance history lives under Git's common directory (`.git/agent-workflow/performance`). It stays on this machine and is never sent anywhere.
- Backups of files `init` changed or removed are kept in `.iwsdk-agent-kit-backups/`, which is git-ignored. Inspect changes before committing.

When you publish a template based on this kit, leave out personal absolute paths, tokens, private project files and licensed assets.
