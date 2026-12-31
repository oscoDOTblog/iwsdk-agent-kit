// Antigravity already reads AGENTS.md and .agents/skills. IWSDK does not set up its MCP servers for it, so the kit does.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

export const MCP_FILE = '.agents/mcp_config.json';
export const RULE_FILE = '.agents/rules/iwsdk-folder-rules.md';
/** The servers IWSDK registers for the tools it supports, under the same names. */
const SERVERS = [
  { name: 'iwsdk-runtime', pkg: '@iwsdk/cli', bin: 'iwsdk', args: ['mcp', 'stdio'] },
  { name: 'iwsdk-reference', pkg: '@iwsdk/reference', bin: 'iwsdk-reference', args: [] },
  { name: 'metavr', pkg: '@meta-quest/metavr', bin: 'metavr', args: ['mcp', 'server'] },
];
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

/** Entries for the servers installed in this project. Paths are absolute: the docs don't say where a server starts. */
export function mcpServers(root) {
  const cwd = resolve(root), servers = {};
  for (const { name, pkg, bin, args } of SERVERS) {
    const dir = join(cwd, 'node_modules', pkg);
    const entry = read(join(dir, 'package.json'))?.bin;
    const script = typeof entry === 'string' ? entry : entry?.[bin];
    if (script && existsSync(join(dir, script))) servers[name] = { command: 'node', args: [join(dir, script), ...args], cwd };
  }
  return servers;
}
export const mcpTracked = root => spawnSync('git', ['ls-files', '--error-unmatch', MCP_FILE], { cwd: root, stdio: 'ignore' }).status === 0;

/**
 * 'ok'; 'missing' when IWSDK is installed but its servers are not registered; 'stale' when they point somewhere else,
 * as after moving the project; null when IWSDK is not installed.
 */
export function mcpStatus(root) {
  const wanted = mcpServers(root);
  if (!wanted['iwsdk-runtime']) return null;
  const have = read(join(root, MCP_FILE))?.mcpServers ?? {};
  if (!have['iwsdk-runtime']) return 'missing';
  return Object.entries(wanted).every(([name, server]) => have[name]?.args?.[0] === server.args[0]) ? 'ok' : 'stale';
}

/** Add IWSDK's servers to the project's config, keeping every other server and setting in it. */
export function installMcp(root, write, actions) {
  const path = join(root, MCP_FILE), servers = mcpServers(root);
  if (!Object.keys(servers).length) return actions.push({ path, action: 'unchanged', reason: 'IWSDK is not installed yet; run init again after npm install' });
  // These entries hold this machine's paths, so they never go into a file the project commits.
  if (mcpTracked(root)) return actions.push({ path, action: 'unchanged', reason: 'Committed by the project; IWSDK servers use paths from this machine, so add them to ~/.gemini/config/mcp_config.json' });
  const current = existsSync(path) ? read(path) : {};
  if (!current || typeof current !== 'object' || Array.isArray(current)) return actions.push({ path, action: 'conflict', reason: 'Not a JSON object; fix it and rerun init' });
  const merged = { ...current, mcpServers: { ...current.mcpServers } };
  // Keep settings the user added to an entry, such as "disabled".
  for (const [name, server] of Object.entries(servers)) merged.mcpServers[name] = { ...merged.mcpServers[name], ...server };
  return write(path, JSON.stringify(merged, null, 2) + '\n');
}
