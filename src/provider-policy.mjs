import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backendName } from './backends.mjs';

/**
 * Provider isolation is a coordinator policy, not a sandbox or billing boundary.
 * Never infer permission to spend on another CLI from a feature's batch JSON.
 */
export function detectCoordinator(source = process.env) {
  const explicit = source.IWSDK_AGENT_COORDINATOR;
  if (explicit) return { backend: backendName(explicit), source: 'IWSDK_AGENT_COORDINATOR' };
  const detected = [];
  if (source.CODEX_THREAD_ID) detected.push({ backend: 'codex', source: 'CODEX_THREAD_ID' });
  if (source.CLAUDECODE && source.CLAUDECODE !== '0' && source.CLAUDECODE !== 'false') {
    detected.push({ backend: 'claude', source: 'CLAUDECODE' });
  }
  // OpenCode sets OPENCODE=1; recent shell tools also expose a session ID.
  if (source.OPENCODE === '1' || source.OPENCODE === 'true' || source.OPENCODE_SESSION_ID?.trim()) {
    detected.push({ backend: 'opencode', source: source.OPENCODE_SESSION_ID?.trim() ? 'OPENCODE_SESSION_ID' : 'OPENCODE' });
  }
  if (detected.length > 1) {
    throw new Error('Conflicting coordinator session markers; set IWSDK_AGENT_COORDINATOR explicitly or run in a clean terminal');
  }
  return detected[0] ?? null;
}

export function readProviderPolicy(repo, source = process.env, { allowUnresolved = false } = {}) {
  const path = join(repo, 'iwsdk-agent-kit.config.json');
  const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  if (config.providerIsolation !== undefined && config.providerIsolation !== 'strict') {
    throw new Error('providerIsolation must be "strict"; provider switching requires an explicit per-command override');
  }
  const coordinator = detectCoordinator(source);
  // Diagnostics and installation never launch models, so they may report an
  // unresolved auto policy. All execution paths keep the strict default.
  const unresolved = config.backend === 'auto' && !coordinator && allowUnresolved;
  return {
    mode: 'strict',
    configuredBackend: unresolved ? null : resolveConfiguredBackend(config.backend, coordinator),
    ...(unresolved ? { warning: 'Auto backend unresolved: set IWSDK_AGENT_COORDINATOR for the current CLI before planning or launching workers, or select a named backend.' } : {}),
    auto: config.backend === 'auto',
    coordinator,
    configPath: path,
  };
}

/**
 * Explicit opt-in: use the provider of the current coordinating CLI.
 * A missing/ambiguous coordinator must fail closed rather than spend on a guess.
 * OpenCode shell markers are supported; stripped environments need an explicit coordinator.
 * Once a batch is planned, its backend remains fixed in batch state.
 */
export function resolveConfiguredBackend(value, coordinator) {
  if (value !== 'auto') return backendName(value ?? 'codex');
  if (!coordinator) {
    throw new Error('backend "auto" follows the coordinating CLI, but none was detected. ' +
      'Set IWSDK_AGENT_COORDINATOR=codex|claude|opencode or select a named backend. No worker was launched.');
  }
  return backendName(coordinator.backend);
}

function approvedTargets(flags) {
  const approved = new Set();
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] !== '--allow-cross-provider') continue;
    if (!flags[i + 1] || flags[i + 1].startsWith('--')) {
      throw new Error('--allow-cross-provider requires a named backend: codex|claude|opencode');
    }
    approved.add(backendName(flags[++i]));
  }
  return approved;
}

/** Enforce at plan AND start, including batches created before this policy existed. */
export function enforceProviderIsolation(policy, workerBackends, flags = [], action = 'run') {
  if (!policy.configuredBackend) throw new Error('Unresolved provider policy: identify the coordinating CLI before execution. No worker was launched.');
  const requested = [...new Set(workerBackends.map(value => backendName(value)))];
  const mismatches = requested.filter(value =>
    value !== policy.configuredBackend || (policy.coordinator && value !== policy.coordinator.backend));
  const approved = approvedTargets(flags);
  if (mismatches.length && (!flags.includes('--approve') || mismatches.some(value => !approved.has(value)))) {
    // Say which check failed: a config mismatch and a session mismatch need different fixes.
    const reasons = [];
    const configMismatches = mismatches.filter(value => value !== policy.configuredBackend);
    if (configMismatches.length) {
      reasons.push(`workers would use ${configMismatches.join(', ')}, but iwsdk-agent-kit.config.json is configured for ${policy.configuredBackend}`);
    }
    const sessionMismatches = policy.coordinator ? mismatches.filter(value => value !== policy.coordinator.backend) : [];
    if (sessionMismatches.length) {
      reasons.push(`this session is ${policy.coordinator.backend} (detected coordinator ${policy.coordinator.backend} from ${policy.coordinator.source}), ` +
        `but workers would use ${sessionMismatches.join(', ')}`);
    }
    throw new Error(
      `Provider isolation blocked ${action}: ${reasons.join('; ')}. ` +
      `To allow it for this command only, add --allow-cross-provider ${mismatches[0]} --approve. ` +
      `To change the default, edit backend in iwsdk-agent-kit.config.json. No worker was launched.`
    );
  }
  return {
    configuredBackend: policy.configuredBackend,
    detectedCoordinator: policy.coordinator?.backend ?? null,
    requested,
    explicitCrossProviderApprovals: mismatches,
  };
}
