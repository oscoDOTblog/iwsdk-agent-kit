import { existsSync, mkdirSync, readFileSync, writeFileSync, lstatSync, readlinkSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMcp, mcpTracked, MCP_FILE, RULE_FILE } from './antigravity.mjs';
import { currentConfig, RETIRED_AGENTS, RETIRED_CONTEXT, RETIRED_NPM_SCRIPTS } from './retired.mjs';
const kitRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const managedStart = '<!-- iwsdk-agent-kit:start -->';
const managedEnd = '<!-- iwsdk-agent-kit:end -->';
// Loaded by every session in the project, so it stays short. Procedures live in skills that load only when needed.
const guidance = `## IWSDK Agent Kit
- Work solo in this session. Do not start subagents or agent teams, or run another AI CLI, unless the user asks for it.
- Read AGENT_CONTEXT.md before changing code, and update it when something in it stops being true.
- Check the installed IWSDK version and the project config before using an API. Never assume grabbing, locomotion or physics is enabled, and never invent SDK APIs.
- Before any emulator, runtime smoke or GPU check, use the iwsdk-runtime skill; for FPS measurements, the iwsdk-perf skill. Never use, restart or stop a runtime you did not start, and never take over a headset.
- If HANDOFF.md exists, or the user is switching tools or stopping mid-task, use the iwsdk-handoff skill.
- Do not overwrite unrelated work or claim checks you did not run. Do not push, merge or deploy without approval.`;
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
/** The only npm scripts the kit adds: `npm run runtime -- <command>` and `npm run perf -- <command>`. */
export const NPM_SCRIPTS = Object.freeze({
  runtime: 'iwsdk-agent-kit runtime', perf: 'iwsdk-agent-kit perf',
});
// Kit-owned skills, installed where each harness looks: Claude Code reads .claude/skills; Codex, OpenCode and Antigravity .agents/skills.
const SKILLS = ['iwsdk-runtime', 'iwsdk-perf', 'iwsdk-handoff'];
export { SKILLS };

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
  const actions = [];
  const backup = (path, previous) => {
    const target = join(root, '.iwsdk-agent-kit-backups', relative(root, path) + '.' + sha256(previous).slice(0, 12) + '.bak');
    actions.push({ path, action: 'backup', backup: target });
    if (!dryRun && !existsSync(target)) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, previous); }
  };
  // mode: 'managed' updates with a backup; 'new-only' never replaces an existing file and reports a conflict; 'create-only'
  // is for files the project owns once created (shared context), which are left as they are without a conflict.
  const write = (path, content, mode = 'managed') => {
    const kind = fileKind(path);
    if (kind === 'other') return actions.push({ path, action: 'conflict', reason: 'Non-regular file preserved' });
    const previous = kind === 'file' ? readFileSync(path, 'utf8') : null;
    if (previous === content) return actions.push({ path, action: 'unchanged' });
    if (previous !== null && mode === 'create-only') return actions.push({ path, action: 'unchanged', reason: 'Project-owned' });
    if (previous !== null && mode === 'new-only') {
      return actions.push({ path, action: 'conflict', reason: 'Existing unmanaged file preserved' });
    }
    if (previous !== null) backup(path, previous);
    actions.push({ path, action: previous === null ? 'create' : 'update' });
    if (!dryRun) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); }
  };

  const remove = (path, previous) => {
    backup(path, previous);
    actions.push({ path, action: 'remove' });
    if (!dryRun) rmSync(path);
  };
  const removeEmptyDir = path => {
    if (dryRun) return;
    try { if (!readdirSync(path).length) rmdirSync(path); } catch { /* not empty or absent */ }
  };

  // All-or-nothing: if any old copy is customized, change nothing and report why.
  const migration = migrateRunner(root, pkg, forceManaged);
  if (migration.conflicts.length) return migration.conflicts;
  for (const { path, previous } of migration.remove) remove(path, previous);
  if (migration.manifest) {
    actions.push({ path: migration.manifest.path, action: 'remove' });
    if (!dryRun) rmSync(migration.manifest.path);
  }
  if (migration.remove.length) removeEmptyDir(join(root, 'scripts'));

  // Feature batches are gone since 0.8. An agent definition is removed only if it was never edited.
  for (const [rel, hashes] of Object.entries(RETIRED_AGENTS)) {
    const path = join(root, rel);
    if (fileKind(path) !== 'file') continue;
    const previous = readFileSync(path, 'utf8');
    if (!hashes.includes(sha256(previous))) { actions.push({ path, action: 'unchanged', reason: 'Edited by the project; the kit no longer uses it' }); continue; }
    remove(path, previous);
    removeEmptyDir(dirname(path));
  }
  const configPath = join(root, 'iwsdk-agent-kit.config.json');
  if (fileKind(configPath) === 'file') {
    const previous = readFileSync(configPath, 'utf8');
    let parsed = null;
    try { parsed = JSON.parse(previous); } catch { /* reported below */ }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) actions.push({ path: configPath, action: 'conflict', reason: 'Not a JSON object; fix it and rerun init' });
    else {
      const { config, dropped } = currentConfig(parsed);
      if (!dropped.length) actions.push({ path: configPath, action: 'unchanged' });
      else if (!Object.keys(config).length) remove(configPath, previous);
      else write(configPath, JSON.stringify(config, null, 2) + '\n');
    }
  }
  for (const name of SKILLS) {
    const text = readFileSync(join(kitRoot, 'skills', name, 'SKILL.md'), 'utf8');
    for (const dir of ['.claude/skills', '.agents/skills']) write(join(root, dir, name, 'SKILL.md'), text);
  }
  const contextPath = join(root, 'AGENT_CONTEXT.md');
  if (fileKind(contextPath) === 'file') {
    // The project owns this file. Only the kit's own words about batches change, where nobody edited them.
    write(contextPath, RETIRED_CONTEXT.reduce((text, [from, to]) => text.replace(from, () => to), readFileSync(contextPath, 'utf8')));
  } else write(contextPath, readFileSync(join(kitRoot, 'templates/AGENT_CONTEXT.md'), 'utf8'), 'create-only');
  const ignorePath = join(root, '.gitignore');
  const ignore = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf8') : '';
  const ignored = ['.iwsdk-agent-kit-backups/', 'HANDOFF.md', ...(mcpTracked(root) ? [] : [MCP_FILE])];
  const missing = ignored.filter(line => !ignore.split(/\r?\n/).includes(line));
  if (missing.length) write(ignorePath, ignore.trimEnd() + (ignore.trim() ? '\n' : '') + missing.join('\n') + '\n');
  write(join(root, RULE_FILE), readFileSync(join(kitRoot, 'templates/antigravity/iwsdk-folder-rules.md'), 'utf8'));
  installMcp(root, write, actions);
  const agentsPath = join(root, 'AGENTS.md');
  try { write(agentsPath, mergeSection(existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '', guidance)); }
  catch (e) { actions.push({ path: agentsPath, action: 'conflict', reason: e.message }); }
  try { installClaudeInstructions(root, write, actions); }
  catch (e) { actions.push({ path: join(root, 'CLAUDE.md'), action: 'conflict', reason: e.message }); }

  pkg.scripts ??= {};
  for (const [name, value] of Object.entries({ ...LEGACY_NPM_SCRIPTS, ...RETIRED_NPM_SCRIPTS })) if (pkg.scripts[name] === value) delete pkg.scripts[name];
  for (const [name, value] of Object.entries(NPM_SCRIPTS)) {
    if (pkg.scripts[name] && pkg.scripts[name] !== value) { actions.push({ path: pkgPath, action: 'conflict', reason: 'Existing script ' + name }); continue; }
    pkg.scripts[name] = value;
  }
  write(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  return actions;
}
