import { existsSync, mkdirSync, readFileSync, writeFileSync, lstatSync, readlinkSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inspectProject } from './doctor.mjs';
const kitRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const managedStart = '<!-- iwsdk-agent-kit:start -->';
const managedEnd = '<!-- iwsdk-agent-kit:end -->';
// Loaded by every session in the project, so it stays short. Procedures live in skills that load only when needed.
const guidance = `## IWSDK Agent Kit
- Work solo. Do not start subagents, agent teams, feature workers or the conductor unless the user has enabled delegation (\`npm run agents -- mode\` shows it). Never enable it yourself: \`npm run agents -- subagents enable --approve\` needs the user's approval.
- Read AGENT_CONTEXT.md before changing code. Only the coordinator edits it, between batches.
- Check the installed IWSDK version and the project config before using an API. Never assume grabbing, locomotion or physics is enabled, and never invent SDK APIs.
- Feature workers use the backend in iwsdk-agent-kit.config.json. Never run another provider's CLI yourself, and with backend "auto" never guess the coordinating CLI from installed tools or keys. \`--allow-cross-provider BACKEND --approve\` needs the user's approval for each command. A worker never starts other agents.
- Before any emulator, runtime smoke or GPU check, use the iwsdk-runtime skill; for FPS measurements, the iwsdk-perf skill. Never use, restart or stop a runtime you did not start, and never take over a headset.
- Do not overwrite unrelated work or claim checks you did not run. Do not push, merge or deploy without approval. Model-written review notes are not evidence, and nothing integrates automatically.`;
// IWSDK 1.0+ (and many projects) make CLAUDE.md load AGENTS.md, either as a link or with an `@AGENTS.md` import line.
// Writing the kit's section into both files would then load it twice in Claude Code, or fail on the link.
const importsAgents = text => /^[ \t]*@(?:\.\/)?AGENTS\.md[ \t]*$/m.test(text);
function removeSection(original) {
  const start = original.indexOf(managedStart), end = original.indexOf(managedEnd);
  if (start < 0 || end < start) return original;
  return (original.slice(0, start).trimEnd() + '\n\n' + original.slice(end + managedEnd.length).trimStart()).trim() + '\n';
}
function installClaudeInstructions(root, write, actions) {
  const agentsPath = join(root, 'AGENTS.md'), claudePath = join(root, 'CLAUDE.md');
  let stat = null;
  try { stat = lstatSync(claudePath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!stat) return write(claudePath, '@AGENTS.md\n', 'new-only');
  if (stat.isSymbolicLink()) {
    const target = resolve(dirname(claudePath), readlinkSync(claudePath));
    if (target === agentsPath) return actions.push({ path: claudePath, action: 'unchanged', reason: 'Links to AGENTS.md' });
    return actions.push({ path: claudePath, action: 'conflict', reason: 'Non-regular file preserved' });
  }
  if (!stat.isFile()) return actions.push({ path: claudePath, action: 'conflict', reason: 'Non-regular file preserved' });
  const text = readFileSync(claudePath, 'utf8');
  // Kit 0.6 created CLAUDE.md holding only its own section, so Claude Code never read AGENTS.md (or IWSDK's
  // guidance there). A file with nothing else in it becomes the import; one with the project's own lines keeps it.
  if (!importsAgents(text) && text.includes(managedStart) && !removeSection(text).trim()) return write(claudePath, '@AGENTS.md\n');
  if (!importsAgents(text)) return write(claudePath, mergeSection(text, guidance));
  // Already imports AGENTS.md: drop a section an older kit version wrote here, so it is not loaded twice.
  if (text.includes(managedStart)) return write(claudePath, removeSection(text));
  return actions.push({ path: claudePath, action: 'unchanged', reason: 'Imports AGENTS.md' });
}
function mergeSection(original, body) {
  const section = `${managedStart}\n${body}\n${managedEnd}`;
  if (!original.includes(managedStart) && !original.includes(managedEnd)) return original.trimEnd() + (original.trim() ? '\n\n' : '') + section + '\n';
  const start = original.indexOf(managedStart), end = original.indexOf(managedEnd);
  if (start < 0 || end < start || original.indexOf(managedStart, start + 1) >= 0) throw Error('Malformed managed instruction section');
  return original.slice(0, start) + section + original.slice(end + managedEnd.length);
}
const sha256 = value => createHash('sha256').update(value).digest('hex');
function fileKind(path) {
  try { return lstatSync(path).isFile() ? 'file' : 'other'; }
  catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
}

// Kit versions before 0.7 copied their runner into the project's scripts/ folder and added these npm scripts.
// 0.7 runs from node_modules; `init` removes the copies it can prove are unmodified (see migrateRunner).
const LEGACY_SCRIPTS = ['agents', 'agent-execution-policy', 'backends', 'cache-audit', 'check-gpu-renderer', 'cli-sync',
  'cli-sync-worker', 'conductor', 'conductor-ai', 'conductor-config', 'evidence', 'handoff', 'patch-iwsdk-gpu',
  'performance', 'performance-sample', 'prompt', 'provider-policy', 'review', 'runtime-guard', 'smoke-shards',
  'smoke-suite', 'usage'].map(name => `scripts/${name}.mjs`);
const LEGACY_NPM_SCRIPTS = {
  ...Object.fromEntries(['mode', 'subagents', 'plan', 'start', 'status', 'conduct', 'conduct-status', 'evidence', 'usage',
    'review-prompt', 'checkpoint', 'handoff', 'retry', 'collect', 'integrate', 'publish', 'cleanup']
    .map(name => ['agents:' + name, 'node scripts/agents.mjs ' + name])),
  'agents:cache-audit': 'node scripts/cache-audit.mjs',
  'dev:managed': 'node scripts/runtime-guard.mjs dev up',
  'dev:managed:restart': 'node scripts/runtime-guard.mjs dev restart --headless --allow-browser-automation',
  'dev:managed:down': 'node scripts/runtime-guard.mjs dev down',
  'dev:managed:status': 'node scripts/runtime-guard.mjs dev status',
  'runtime:status': 'node scripts/runtime-guard.mjs status',
  'runtime:gpu': 'node scripts/runtime-guard.mjs gpu --require-hardware',
  'runtime:smoke': 'node scripts/runtime-guard.mjs run --require-server --gpu-check --require-hardware --',
  'runtime:recover': 'node scripts/runtime-guard.mjs recover',
  'runtime:patch-gpu': 'node scripts/patch-iwsdk-gpu.mjs',
  'runtime:shards': 'node scripts/smoke-shards.mjs',
  'perf:daily': 'node scripts/runtime-guard.mjs run --require-server -- node scripts/performance.mjs capture',
  'perf:quest': 'node scripts/performance.mjs quest',
  'perf:report': 'node scripts/performance.mjs report',
};
/** The only npm scripts the kit adds: `npm run agents -- <command>`, `runtime -- <command>`, `perf -- <command>`. */
export const NPM_SCRIPTS = Object.freeze({
  agents: 'iwsdk-agent-kit batch', runtime: 'iwsdk-agent-kit runtime', perf: 'iwsdk-agent-kit perf',
});
// Agent definitions are installed once and then belong to the project. A copy that matches a version some kit release
// installed (templates/versions.json) was never edited, so init may update it, with a backup; anything else is kept.
const TEMPLATES = [
  ['templates/.codex/agents/feature_engineer.toml', '.codex/agents/feature_engineer.toml'],
  ['templates/.claude/agents/feature-engineer.md', '.claude/agents/feature-engineer.md'],
  ['templates/.opencode/agents/feature-engineer.md', '.opencode/agents/feature-engineer.md'],
];
// Kit-owned skills, installed where each harness looks: Claude Code reads .claude/skills, Codex and OpenCode .agents/skills.
const SKILLS = ['iwsdk-runtime', 'iwsdk-perf'];
export { TEMPLATES, SKILLS };
export const TEMPLATE_VERSIONS = JSON.parse(readFileSync(join(kitRoot, 'templates/versions.json'), 'utf8'));

function readManifest(root) {
  const path = join(root, '.iwsdk-agent-kit.manifest.json');
  const kind = fileKind(path);
  if (kind === 'other') throw new Error('Refusing non-regular installer manifest');
  if (kind === 'missing') return null;
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (manifest.version !== 1 || !manifest.managed || typeof manifest.managed !== 'object' || Array.isArray(manifest.managed) ||
      Object.values(manifest.managed).some(v => typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v))) {
    throw new Error('Malformed installer manifest; refusing to remove old runner scripts');
  }
  return { path, managed: manifest.managed };
}

/**
 * Plan the removal of runner copies an older kit put in scripts/. Only files the old manifest lists with a matching
 * hash are provably unmodified. Without a manifest (kit 0.5 and earlier) nothing can be proved, so the copies count
 * as customized. A project the kit never touched (no manifest, none of its npm scripts) is left alone entirely: its
 * own scripts/ files are not the kit's. Returns { remove, conflicts, manifest }.
 */
function migrateRunner(root, pkg, forceManaged) {
  const manifest = readManifest(root);
  const usedOldScripts = Object.entries(LEGACY_NPM_SCRIPTS).some(([name, value]) => pkg.scripts?.[name] === value);
  if (!manifest && !usedOldScripts) return { remove: [], conflicts: [], manifest: null };
  const candidates = manifest ? Object.keys(manifest.managed).filter(rel => LEGACY_SCRIPTS.includes(rel)) : LEGACY_SCRIPTS;
  const remove = [], conflicts = [];
  for (const rel of candidates) {
    const path = join(root, rel), kind = fileKind(path);
    if (kind === 'missing') continue;
    if (kind === 'other') { conflicts.push({ path, action: 'conflict', reason: 'Non-regular runner script preserved' }); continue; }
    const previous = readFileSync(path, 'utf8');
    if (manifest?.managed[rel] === sha256(previous) || forceManaged) remove.push({ path, rel, previous });
    else conflicts.push({ path, action: 'conflict', reason: 'Customized runner copy from kit 0.6 or earlier. The kit now runs ' +
      'from node_modules: port your changes, then rerun init with --force-managed to back up and remove it' });
  }
  // A customized npm script that still runs a copy would break once the copy is gone.
  const removed = new Set(remove.map(r => r.rel));
  for (const [name, value] of Object.entries(pkg.scripts ?? {})) {
    if (LEGACY_NPM_SCRIPTS[name] === value) continue;
    const runs = String(value).match(/scripts\/[a-z-]+\.mjs/g)?.filter(rel => removed.has(rel));
    if (runs?.length && !forceManaged) conflicts.push({ path: join(root, 'package.json'), action: 'conflict',
      reason: `npm script ${name} runs ${runs.join(', ')}, which kit 0.7 removes; change it to npx iwsdk-agent-kit ... or use --force-managed` });
  }
  return { remove, conflicts, manifest };
}

export function install(root = process.cwd(), { dryRun = false, forceManaged = false } = {}) {
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) throw Error('Run inside a project with package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const detected = inspectProject(root);
  const actions = [];
  const backup = (path, previous) => {
    const target = join(root, '.iwsdk-agent-kit-backups', relative(root, path) + '.' + sha256(previous).slice(0, 12) + '.bak');
    actions.push({ path, action: 'backup', backup: target });
    if (!dryRun && !existsSync(target)) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, previous); }
  };
  // mode: 'managed' updates with a backup; 'new-only' never replaces an existing file and reports a conflict unless it
  // matches a `known` hash of an earlier, never-edited kit version (then it is updated with a backup); 'create-only' is
  // for files the project owns once created (config, shared context), which are left as they are without a conflict.
  const write = (path, content, mode = 'managed', known = []) => {
    const kind = fileKind(path);
    if (kind === 'other') return actions.push({ path, action: 'conflict', reason: 'Non-regular file preserved' });
    const previous = kind === 'file' ? readFileSync(path, 'utf8') : null;
    if (previous === content) return actions.push({ path, action: 'unchanged' });
    if (previous !== null && mode === 'create-only') return actions.push({ path, action: 'unchanged', reason: 'Project-owned' });
    if (previous !== null && mode === 'new-only' && !known.includes(sha256(previous))) {
      return actions.push({ path, action: 'conflict', reason: 'Existing unmanaged file preserved' });
    }
    if (previous !== null) backup(path, previous);
    actions.push({ path, action: previous === null ? 'create' : 'update' });
    if (!dryRun) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); }
  };

  // All-or-nothing: if any old copy is customized, change nothing and report why.
  const migration = migrateRunner(root, pkg, forceManaged);
  if (migration.conflicts.length) return migration.conflicts;
  for (const { path, previous } of migration.remove) {
    backup(path, previous);
    actions.push({ path, action: 'remove' });
    if (!dryRun) rmSync(path);
  }
  if (migration.manifest) {
    actions.push({ path: migration.manifest.path, action: 'remove' });
    if (!dryRun) rmSync(migration.manifest.path);
  }
  if (!dryRun && migration.remove.length) {
    try { if (!readdirSync(join(root, 'scripts')).length) rmdirSync(join(root, 'scripts')); } catch { /* not empty or absent */ }
  }

  for (const [from, to] of TEMPLATES) write(join(root, to), readFileSync(join(kitRoot, from), 'utf8'), 'new-only', TEMPLATE_VERSIONS[to]);
  for (const name of SKILLS) {
    const text = readFileSync(join(kitRoot, 'skills', name, 'SKILL.md'), 'utf8');
    for (const dir of ['.claude/skills', '.agents/skills']) write(join(root, dir, name, 'SKILL.md'), text);
  }
  write(join(root, 'AGENT_CONTEXT.md'), readFileSync(join(kitRoot, 'templates/AGENT_CONTEXT.md'), 'utf8'), 'create-only');
  const ignorePath = join(root, '.gitignore');
  const ignore = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf8') : '';
  if (!ignore.split(/\r?\n/).includes('.iwsdk-agent-kit-backups/')) {
    write(ignorePath, ignore.trimEnd() + (ignore.trim() ? '\n' : '') + '.iwsdk-agent-kit-backups/\n');
  }
  const agentsPath = join(root, 'AGENTS.md');
  try { write(agentsPath, mergeSection(existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '', guidance)); }
  catch (e) { actions.push({ path: agentsPath, action: 'conflict', reason: e.message }); }
  try { installClaudeInstructions(root, write, actions); }
  catch (e) { actions.push({ path: join(root, 'CLAUDE.md'), action: 'conflict', reason: e.message }); }

  const base = detected.git ? (['dev', 'main', 'master'].find(branch => branchExists(root, branch)) ?? 'main') : 'main';
  write(join(root, 'iwsdk-agent-kit.config.json'), JSON.stringify({ version: 2, baseBranch: base, backend: 'codex',
    providerIsolation: 'strict', maxConcurrency: 2, agentExecution: { subagentsEnabled: false } }, null, 2) + '\n', 'create-only');

  pkg.scripts ??= {};
  for (const [name, value] of Object.entries(LEGACY_NPM_SCRIPTS)) if (pkg.scripts[name] === value) delete pkg.scripts[name];
  for (const [name, value] of Object.entries(NPM_SCRIPTS)) {
    if (pkg.scripts[name] && pkg.scripts[name] !== value) { actions.push({ path: pkgPath, action: 'conflict', reason: 'Existing script ' + name }); continue; }
    pkg.scripts[name] = value;
  }
  write(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  return actions;
}
function branchExists(cwd, branch) {
  return spawnSync('git', ['show-ref', '--verify', '--quiet', 'refs/heads/' + branch], { cwd }).status === 0;
}
