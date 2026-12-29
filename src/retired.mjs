// What kit 0.7 and earlier installed for feature batches, which 0.8 removed. init cleans these up and doctor reports
// whatever is left. Performance history also lives under .git/agent-workflow, and is still in use.

/** sha256 of every feature-engineer definition a kit release installed. A copy that matches was never edited. */
export const RETIRED_AGENTS = Object.freeze({
  '.codex/agents/feature_engineer.toml': [
    'f646ffb5f37528adba6f01ab3fa58c386038f2c9419d78bfbf0ec97a1a41e4fd',
    '4224d436863038f6a5722cd8d73242c34cbc59a9df17c89f95b8ae64abdea998',
    'b252a287ae8e8d64c8c6eec7d772feab189b20548f5dd73e6b55c60cdae97a87',
    'c618b814d3021790555d13e388bbd817608e2d255cd5a679ec870ede39288515',
  ],
  '.claude/agents/feature-engineer.md': [
    '6803c35be1490ad80b3b83d40a93bb9ef7ef42e291d79ffbf05cb1c3f2ad8551',
    '59bacbb84e965728b3a35f9861c4e70deb2500c9f507b03c213face8ea15f70b',
    'e30d918dbd38f3421ad8a47be7b307e4858bab5745d5beef920072cbf8e0d55d',
    'b29a685c55df0f83ad2173e17d08dcb79dbcfbe5a13451d3375bf81667ee7c5e',
  ],
  '.opencode/agents/feature-engineer.md': [
    '68fa65a06769ed116173ce01ff3768f2dbde1bc084a673616caa71d749418e2d',
    '25081d641b6bc834b19bfa6c361de4c245ea28be7498a16d30132937d3b019f0',
    '7818f1094178a14291dcb2ab29e078cfe0e168fec1e2e90fdf5e8332175365f1',
    '8f70c8f56a080e3603fc29d8f5ed3e084f8b80ddb31f1a3908ce3342eafe68da',
    '04e376799d28fcdc0658671291dfd533ab793f757c691c996666399512992efa',
  ],
});
/** npm scripts kit 0.7 added for feature batches. Removed only while they still have that value. */
export const RETIRED_NPM_SCRIPTS = Object.freeze({ agents: 'iwsdk-agent-kit batch' });
/** Keys of iwsdk-agent-kit.config.json that nothing reads any more. */
const RETIRED_KEYS = ['version', 'baseBranch', 'backend', 'providerIsolation', 'maxConcurrency', 'agentExecution',
  'workerModels', 'promptContextBudget', 'conductor'];

/** The config without retired keys, and the names of the keys that were dropped. */
export function currentConfig(config) {
  const kept = { ...config }, dropped = [];
  for (const key of RETIRED_KEYS) if (Object.hasOwn(kept, key)) { delete kept[key]; dropped.push(key); }
  if (kept.verification && typeof kept.verification === 'object' && Object.hasOwn(kept.verification, 'workerFirstPort')) {
    const { workerFirstPort, ...verification } = kept.verification;
    dropped.push('verification.workerFirstPort');
    if (Object.keys(verification).length) kept.verification = verification; else delete kept.verification;
  }
  return { config: kept, dropped };
}

/** Passages the kit wrote into AGENT_CONTEXT.md that describe batches. Replaced only where they are still word for word. */
export const RETIRED_CONTEXT = [
  [`This file is the **human-reviewed, version-controlled project memory** for Codex,
Claude Code and OpenCode. All harnesses must read it before changing code.
Provider selection is controlled by \`iwsdk-agent-kit.config.json\`, **not** this
context file. Never use a historical statement here to select a paid CLI.

> Keep this short, factual, and safe to commit. Do not store credentials, private
> transcripts, personal data, or unverified claims. Update it between feature
> batches or at deliberate review checkpoints, not concurrently from workers.`, `This file is the **human-reviewed, version-controlled project memory**. Every coding tool reads it before changing code.

> Keep this short, factual, and safe to commit. Do not store credentials, private
> transcripts, personal data, or unverified claims. Update it when something here
> stops being true, not after every task.`],
  [`## Handoff protocol

- Read this file, AGENTS.md, and any feature handoff path supplied by the runner.
- Check \`git status\`, recent commits and current branch before modifying files.
- When interrupted or out of quota, stop and report; do not erase partial changes.
- Coordinator-generated per-feature checkpoints live in the Git common directory at
  \`agent-workflow/batches/<batch>/handoffs/<feature>.md\` and are not auto-committed.
- A new backend may continue only after an explicit, reviewed handoff.`, `## Before you change code

- Read this file and AGENTS.md. Check \`git status\`, the current branch and recent commits.
- When interrupted or out of quota, stop and report; do not erase partial changes.`],
];
