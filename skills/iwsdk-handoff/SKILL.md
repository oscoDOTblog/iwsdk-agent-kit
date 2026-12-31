---
name: iwsdk-handoff
description: Hand unfinished work to another coding tool or session (Codex, Claude Code, OpenCode, Antigravity), or pick it up from one. Use when the user is switching tools, close to a usage limit or stopping mid-task, and at the start of a session when HANDOFF.md exists or the user says another tool was working on this.
---

# Handing work between tools

<!-- Installed by iwsdk-agent-kit. init replaces this file and keeps a backup; put project notes in AGENT_CONTEXT.md. -->

`HANDOFF.md` in the project root carries one unfinished task from one tool to the next. Git ignores it. Facts that stay true after the task belong in AGENT_CONTEXT.md instead.

## Handing off

1. Stop at the nearest sensible point. Do not start anything new, and do not commit, stash or discard changes unless the user asks.
2. Write `HANDOFF.md`, replacing any old one. Keep it under 40 lines and state only what you checked:

   ```markdown
   # Handoff (date, time, from which tool)
   Goal: what the user asked for, in their words where it matters
   Branch: name, last commit, and whether there are uncommitted changes
   Done: what works, and how you know
   Broken or unfinished: file and symptom, and what you already ruled out
   Next: the very next step, then the ones after it
   Decided: choices the user made that must not be reopened
   Checks: commands you ran and their results; what you did not check
   Dev server: stopped, or left running on purpose (scope and port)
   ```
3. Stop the dev server if you started it, unless the user wants it left up.
4. Tell the user it is ready, and what to say to the next tool: "Continue from HANDOFF.md".

If the user is close to a limit, write the file straight away, then update it after each finished step. A tool that runs out cannot write it.

The file stays in this folder. To continue on another machine or in a cloud session, ask the user to approve a commit on a work branch that includes it (`git add -f HANDOFF.md`) and a push.

## Picking up

1. Read `HANDOFF.md`, then check it against `git status`, `git diff` and `git log -5`. Where they disagree, trust Git and tell the user.
2. No `HANDOFF.md`? Work out what was in progress from the uncommitted changes and recent commits, say what you found, and ask before building on a guess.
3. Rerun one cheap check, such as the typecheck, before you rely on "Done". Keep partial changes: do not reset or redo them.
4. Check `npm run runtime -- status`. Use or stop this worktree's dev server only if the handoff says it was left running, or the user agrees.
5. Continue from "Next". Do not reopen what is listed under "Decided".
6. When the task is finished, delete `HANDOFF.md`, and move anything lasting to AGENT_CONTEXT.md.
