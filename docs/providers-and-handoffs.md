# Providers and handoffs

The kit supports **Codex**, **Claude Code** and **OpenCode** as worker CLIs. By default a batch only ever uses one: the project's configured backend. It never spends another provider's allowance on its own, not after a failure and not after a quota stop.

## The configured provider

`iwsdk-agent-kit.config.json` names the worker CLI:

```json
{ "backend": "codex", "providerIsolation": "strict" }
```

Use `claude` or `opencode` when you want those workers by default. This setting controls the kit's worker launcher, not the model in your interactive session. `providerIsolation` can only be `"strict"`, and older configs without it are strict too.

The kit checks the provider when it plans a batch, and again at every start, retry and handoff, including for batches planned by older versions. A batch file, a `--backend` flag or a feature's own `backend` cannot quietly select a different provider.

When it can, the kit also checks which CLI is coordinating the session:

| Coordinator | Detected from |
| --- | --- |
| Codex | `CODEX_THREAD_ID` |
| Claude Code | `CLAUDECODE` |
| OpenCode | `OPENCODE=1` or `OPENCODE_SESSION_ID` |
| Any | `IWSDK_AGENT_COORDINATOR=codex\|claude\|opencode` (explicit) |

If the session and the config disagree, the run is blocked, and the error says which of the two caused it. Detection is best effort: without markers, the config decides. Conflicting markers fail closed.

### Following the session: `backend: "auto"`

`"auto"` uses whichever CLI is coordinating the batch. It is an opt-in, not a fallback. Without a detected coordinator it blocks planning and execution, though `init` and `doctor` still work. The provider is fixed when the batch is planned, so starting it later from a different CLI is blocked. In a shell that strips the markers, launch the coordinating CLI with one, for example `IWSDK_AGENT_COORDINATOR=opencode opencode`. Do not export a fixed value globally if you switch between CLIs.

## Using another provider on purpose

Name the provider on **each** command that needs it, together with `--approve`. Approval given at planning does not carry over to a later start:

```bash
npm run agents -- plan features.json --backend opencode --allow-cross-provider opencode --approve
npm run agents -- start my-batch --allow-cross-provider opencode --approve
```

For a batch with several non-default providers, repeat `--allow-cross-provider BACKEND` for each. Batch state records the provider and the override used at every step. Agents must not add these flags on their own; they need the user's approval.

## Shared context

`init` creates `AGENT_CONTEXT.md` if it is missing and never changes it afterwards. Keep it short, factual and safe to commit: the project goal, architecture, SDK capabilities, decisions, status, verification and next actions. Every worker prompt includes it, within `promptContextBudget.projectChars`.

Only the coordinator updates it, between batches. Workers must not edit it at the same time. It never carries secrets, transcripts or hidden model state between providers. Provider choice belongs in the config, not in this file: if it still says "Claude is our backend" while the config says `codex`, fix the sentence.

## Checkpoints

The coordinator writes a checkpoint for each feature when a worker finishes or fails, about every 60 seconds while it runs, and on request:

```bash
npm run agents -- checkpoint my-batch            # every feature
npm run agents -- checkpoint my-batch pickup     # one feature
```

Checkpoints live in Git's common directory, at `.git/agent-workflow/batches/<batch>/handoffs/<feature>.md`, next to a bounded `<feature>.compact.md` that the next worker's prompt uses. They record the assignment, provider, status, baseline and current commit, owned paths, acceptance criteria, Git status, the last error and the worker's last report (unverified). They stay on this machine and are not committed. Git and the worker's report are the verifiable state: a checkpoint cannot capture a model's unwritten progress.

## Handing off a stopped feature

When a worker stops on a quota, rate limit, sign-in problem or any other failure, the coordinator keeps its worktree and logs. The failure label is a hint from the log text, not proof.

1. Inspect `npm run agents -- status my-batch`, the checkpoint, the logs and the feature worktree's diff.
2. Review and commit any uncommitted partial work on the feature branch. Never reset or delete it.
3. Reassign the feature, then start it again:

```bash
npm run agents -- handoff my-batch pickup --backend opencode --allow-cross-provider opencode --approve
npm run agents -- start my-batch --allow-cross-provider opencode --approve
```

The next worker gets the same assignment, the shared context and the previous checkpoint. A handoff is refused while the worker is still running or its worktree has uncommitted changes. To try again on the same provider, `npm run agents -- retry my-batch pickup --approve` marks the stopped feature pending, and the next `start` launches it.

**Why not switch providers automatically?** CLI quota messages and exit codes differ, and a worker may have edited or committed files before it stopped. Blind retries can duplicate changes, spend credits and damage work.

## What this protects, and what it doesn't

This is a guardrail in the kit's runner, not an operating-system boundary. It controls which CLI the kit's workers launch. It cannot stop a direct `claude -p` call made outside the kit, or prove that an agent did not add an override flag without approval. For a hard restriction, remove other providers' CLIs or credentials from the environment. The kit cannot read subscription usage or billing.
