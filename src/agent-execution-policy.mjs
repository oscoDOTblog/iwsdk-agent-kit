// Restrict *additional* model processes. The interactive model and quota are
// not reliably observable by this runner, so delegation is disabled by default.
// Native harness subagents must also obey AGENTS.md; this is a runner-level gate.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_AGENT_EXECUTION = Object.freeze({ subagentsEnabled: false });

export function validateAgentExecutionPolicy(config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('agentExecution must be an object');
  }
  const unknown = Object.keys(config).filter(key => key !== 'subagentsEnabled');
  if (unknown.length) {
    throw new Error('Unknown agentExecution setting: ' + unknown.join(', '));
  }
  const subagentsEnabled = Object.hasOwn(config, 'subagentsEnabled') ? config.subagentsEnabled : false;
  if (typeof subagentsEnabled !== 'boolean') {
    throw new Error('agentExecution.subagentsEnabled must be a boolean');
  }
  return { subagentsEnabled };
}

export function readAgentExecutionPolicy(repo) {
  const path = join(repo, 'iwsdk-agent-kit.config.json');
  const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return validateAgentExecutionPolicy(config.agentExecution);
}

export function enforceAgentExecutionPolicy(policy, flags = [], action = 'start') {
  if (policy.subagentsEnabled !== true) {
    throw new Error('Subagent workflow is disabled: blocked ' + action +
      '. Work in the current model session. The --approve and --allow-delegation flags ' +
      'cannot bypass the disabled toggle. Explicitly enable it with ' +
      'npm run agents:subagents -- enable --approve or set ' +
      'agentExecution.subagentsEnabled=true in iwsdk-agent-kit.config.json.');
  }
  // Starting workers and AI conductor still require existing --approve gates.
  // Other provider-isolation and explicit authorization safeguards still apply.
  return { subagentsEnabled: true, allowed: true, reason: 'explicit project toggle' };
}
