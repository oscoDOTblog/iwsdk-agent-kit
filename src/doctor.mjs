import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mcpStatus } from './antigravity.mjs';
import { detectHarness } from './harness.mjs';
import { currentConfig, RETIRED_AGENTS, RETIRED_NPM_SCRIPTS } from './retired.mjs';
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
/** IWSDK minor versions this kit was checked against: { min, max }, both inclusive. Kept in the kit's package.json. */
export const TESTED_IWSDK = read(new URL('../package.json', import.meta.url)).testedIwsdk;
/** The installed @iwsdk/core version, or an exact version from package.json before `npm install`. Null if unclear. */
function sdkVersion(root, declared) {
  const installed = read(join(root, 'node_modules/@iwsdk/core/package.json'))?.version;
  return installed ?? /^\d+\.\d+\.\d+\S*$/.exec(declared ?? '')?.[0] ?? null;
}
/** 'older' or 'newer' when a version's minor is outside the tested range, otherwise null. Prereleases count as their minor. */
export function sdkOutsideTested(version, { min, max } = TESTED_IWSDK) {
  const minor = text => { const m = /^(\d+)\.(\d+)/.exec(text ?? ''); return m && [Number(m[1]), Number(m[2])]; };
  const at = minor(version), below = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  if (!at) return null;
  return below(at, minor(min)) ? 'older' : below(minor(max), at) ? 'newer' : null;
}
/** What is left of the feature batches that kit 0.8 removed. */
function batchLeftovers(root, pkg) {
  const config = read(join(root, 'iwsdk-agent-kit.config.json'));
  const common = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  let batches = [];
  if (common.status === 0) {
    try { batches = readdirSync(join(resolve(root, common.stdout.trim()), 'agent-workflow', 'batches')); } catch { /* none */ }
  }
  return {
    configKeys: config && typeof config === 'object' ? currentConfig(config).dropped : [],
    agents: Object.keys(RETIRED_AGENTS).filter(path => existsSync(join(root, path))),
    npmAlias: pkg.scripts?.agents === RETIRED_NPM_SCRIPTS.agents,
    scripts: Object.entries(pkg.scripts ?? {}).filter(([name, value]) => RETIRED_NPM_SCRIPTS[name] !== value &&
      /\biwsdk-agent-kit (batch|cache-audit)\b|\bnpm run agents\b/.test(value)).map(([name]) => name),
    batches,
  };
}
export function inspectProject(root = process.cwd()) {
  const pkg = read(join(root, 'package.json')) ?? {};
  const manifest = read(join(root, 'iwsdk.config.json'));
  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const sdk = Object.fromEntries(Object.entries(deps).filter(([key]) => /iwsdk|immersive-web/i.test(key)));
  return {
    root, git: git.status === 0 ? git.stdout.trim() : null,
    node: process.version, language: existsSync(join(root, 'tsconfig.json')) ? 'TypeScript' : 'unknown',
    sdk, sdkVersion: sdkVersion(root, sdk['@iwsdk/core']), testedIwsdk: TESTED_IWSDK, scripts: pkg.scripts ?? {}, manifest: manifest ?? 'not found',
    harness: detectHarness(),
    antigravity: { mcp: mcpStatus(root), iwsdkSkills: existsSync(join(root, '.agents/skills/iwsdk-dev')) },
    capabilities: manifest?.world?.features ?? 'unknown',
    // Kit 0.6 and earlier copied the runner into scripts/ and added agents:* npm scripts; init migrates them.
    legacyRunner: existsSync(join(root, '.iwsdk-agent-kit.manifest.json')) || Object.keys(pkg.scripts ?? {}).some(name => name.startsWith('agents:')),
    batchLeftovers: batchLeftovers(root, pkg),
    notes: ['IWSDK capabilities are detected, not modified', 'Unknown settings require manual verification'],
  };
}
