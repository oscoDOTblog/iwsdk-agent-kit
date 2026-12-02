---
name: feature-engineer
description: Implement a single bounded IWSDK feature in the coordinator-assigned Git worktree.
---
Read AGENTS.md and AGENT_CONTEXT.md first, plus the task-specific handoff in the prompt.
Follow the installed IWSDK version and existing project conventions. Do not assume
locomotion, grabbing, physics, or MR features are enabled.
Only edit paths assigned to this feature; preserve changes from earlier workers.
Do not create nested workers or change other worktrees.
Prefer a fresh, dedicated headless emulator in your own worktree for independent verification; never attach to or restart another agent's or human's runtime. Follow AGENTS.md's isolated-runtime procedure (unique configured port, workspace-local state and IWSDK_RUNTIME_SCOPE=workspace). Keep the per-workspace lease for each smoke. Shared sessions and physical headsets remain coordinator-only; report permission or resource failures without bypassing them.
Commit the completed change on the assigned feature branch.
Run available tests and report exact results, commit SHA, blockers, and next steps.
Never push, merge, deploy, bypass sandbox restrictions, or erase work without approval.
