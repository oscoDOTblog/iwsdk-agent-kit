/** Which coding tool this command runs in, from the marker each one sets in its shell. */
export const HARNESSES = Object.freeze({
  codex: { name: 'Codex', markers: ['CODEX_THREAD_ID'] },
  claude: { name: 'Claude Code', markers: ['CLAUDECODE'] },
  antigravity: { name: 'Antigravity', markers: ['ANTIGRAVITY_AGENT'] },
  opencode: { name: 'OpenCode', markers: ['OPENCODE', 'OPENCODE_SESSION_ID'] },
});
const set = value => Boolean(value?.trim()) && !['0', 'false'].includes(value.trim());
/** A key of HARNESSES, or null when no marker is set or two tools' markers are. It is only ever used as a label. */
export function detectHarness(env = process.env) {
  // For shells that strip the markers. The name is from when the kit coordinated batches.
  if (env.IWSDK_AGENT_COORDINATOR) return env.IWSDK_AGENT_COORDINATOR;
  const found = Object.keys(HARNESSES).filter(key => HARNESSES[key].markers.some(name => set(env[name])));
  return found.length === 1 ? found[0] : null;
}
