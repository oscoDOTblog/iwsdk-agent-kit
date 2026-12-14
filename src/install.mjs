import { existsSync, mkdirSync, readFileSync, writeFileSync, lstatSync, readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectProject } from './doctor.mjs';
const kitRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const managedStart = '<!-- iwsdk-agent-kit:start -->';
const managedEnd = '<!-- iwsdk-agent-kit:end -->';
const guidance = `Use the IWSDK project's installed SDK version and inspect its config before implementing features.
Follow existing architecture; never assume grabbing, locomotion or physics is enabled.
Default to SOLO: no native subagents, agent teams, feature workers or AI conductors unless the user explicitly enables delegation.
Never enable it yourself; inspect agents:mode, and only use agents:subagents -- enable --approve with user authorization.
For user-approved parallel work, plan isolated Git worktrees through the installed agent runner.
Provider isolation is strict by default: use the backend in iwsdk-agent-kit.config.json
for feature workers. If the active coordinator is detected, it must also match.
With backend auto, identify the actual coordinating CLI using its session markers or an explicit IWSDK_AGENT_COORDINATOR value supplied for this session; do not guess or infer it from installed executables or API keys. An unresolved auto backend blocks worker execution, not init or doctor.
Never silently invoke another provider CLI, including from a Codex or Claude session.
Cross-provider plan/start/handoff needs user authorization naming the target provider
and explicit --allow-cross-provider BACKEND --approve on EACH affected command.
Do not add these flags without the user's approval. A worker must not start other agents.
Read AGENT_CONTEXT.md before work and the coordinator's task checkpoint when resuming.
Only the coordinator updates AGENT_CONTEXT.md between batches; workers must not race to edit it.
For independent emulator testing, prefer a fresh dedicated app worktree (not another tab of the active workspace).
Before starting, confirm the installed IWSDK CLI supports workspace-local runtime state, configure a distinct unused Vite server.port with strict port behavior in that worktree, and verify MCP/CLI targets resolve to it. Never copy live .iwsdk/runtime state or browser profiles. Do not commit temporary port overrides.
From that worktree export IWSDK_RUNTIME_SCOPE=workspace (keep it set for all lifecycle and smoke commands), then use npm run dev:managed, npm run dev:managed:status, npm run runtime:smoke -- COMMAND, and npm run dev:managed:down. Confirm the reported URL/port and browser command readiness before input; stop only the runtime you started. IWSDK_DEV_PORT is metadata, not a port setting.
Do not switch guard scopes for an existing runtime, adopt an unknown session, use another worktree's MCP endpoint, or restart/stop someone else's browser. If isolation cannot be established, report the blocker and request coordinated verification; never fall back to the active instance.
Shared/manual browser sessions and physical headset access remain exclusive and coordinator-controlled; use the existing shared guard (default or IWSDK_RUNTIME_SCOPE=shared) for those sessions. Keep each lease across setup, input and evidence collection. Never bypass permissions or the cooperative guard.
Keep runtime smokes fast and exact. Call the CLI through scripts/cli-sync.mjs (iwsdkSync/iwsdkRun keep one CLI worker; a process per call costs ~0.2 s), read several components in one ecs query, and poll by wall clock for the state you expect instead of fixed waits, checking the value you polled (a second read can miss short-lived state). Every failed check must print the value it saw. Never edit app source while smokes run (the dev server reloads the page mid-run). List smokes in a suite module run by scripts/smoke-suite.mjs: a small core tier for every change, the full suite before release or after wide changes, runtime:shards for parallel workspace-scoped shards when the GPU allows; mark reusePrepare only on smokes proven to pass after a sibling on the same prepared page.
Track frame performance daily on the integration branch and before/after performance-sensitive changes: use perf:daily for prepared managed-browser scenarios, perf:quest for post-warmup VrApi logs, and perf:report for the daily summary. Use a stable scenario/profile (hardware, SDK/browser, refresh rate, resolution, build, content seed and settings), profiler off, and mark --uncontended only after checking other GPU loads are absent. Never compare emulator page cadence with Quest FPS; record blocked or missing runs explicitly, not estimates. Do not start paid agents, take over headsets or install schedulers automatically. Keep per-frame work allocation-free; check project-specific performance rules.
Do not invent SDK APIs, overwrite unrelated work, or claim unexecuted tests.
Do not push, merge or deploy without explicit approval.
Conductor Mode is opt-in, requires --approve, and never bypasses provider isolation.
Do not treat model-generated review notes as evidence or allow auto-integration.`;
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
export function install(root = process.cwd(), { dryRun = false, forceManaged = false } = {}) {
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) throw Error('Run inside a project with package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const detected = inspectProject(root);
  const actions = [];
  const manifestPath = join(root, '.iwsdk-agent-kit.manifest.json');
  if (fileKind(manifestPath) === 'other') {
    throw new Error('Refusing non-regular installer manifest');
  }
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) :
    { version: 1, managed: {} };
  if (manifest.version !== 1 || !manifest.managed ||
      typeof manifest.managed !== 'object' || Array.isArray(manifest.managed) ||
      Object.values(manifest.managed).some(v => typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v))) {
    throw new Error('Malformed installer manifest; refusing managed script overwrite');
  }
  const nextManaged = { ...manifest.managed };
  const write = (path, content, mode = 'managed') => {
    const managedScript = mode === 'managed-script';
    const rel = relative(root, path);
    const kind = fileKind(path);
    const existed = kind !== 'missing';
    if (kind === 'other') {
      actions.push({ path, action: 'conflict', reason: 'Non-regular file preserved' });
      return;
    }
    const previous = existed ? readFileSync(path, 'utf8') : null;
    if (previous === content) {
      actions.push({ path, action: 'unchanged' });
      if (managedScript) nextManaged[rel] = sha256(content);
      return;
    }
    if (existed && mode === 'new-only') {
      actions.push({ path, action: 'conflict', reason: 'Existing unmanaged file preserved' });
      return;
    }
    if (existed && managedScript && !forceManaged &&
        manifest.managed[rel] !== sha256(previous)) {
      actions.push({ path, action: 'conflict',
        reason: 'Locally modified or legacy runner preserved; review diff and use --force-managed to back up and replace explicitly' });
      return;
    }
    if (existed && (mode === 'managed' || managedScript)) {
      const backup = join(root, '.iwsdk-agent-kit-backups', rel + '.' + sha256(previous).slice(0, 12) + '.bak');
      actions.push({ path, action: 'backup', backup });
      if (!dryRun && !existsSync(backup)) {
        mkdirSync(dirname(backup), { recursive: true });
        writeFileSync(backup, previous);
      }
    }
    actions.push({ path, action: existed ? 'update' : 'create' });
    if (managedScript) nextManaged[rel] = sha256(content);
    if (!dryRun) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); }
  };
  const entries = [
    ['src/orchestrator.mjs','scripts/agents.mjs'],
    ['src/backends.mjs','scripts/backends.mjs'],
    ['src/handoff.mjs','scripts/handoff.mjs'],
    ['src/provider-policy.mjs','scripts/provider-policy.mjs'],
    ['src/prompt.mjs','scripts/prompt.mjs'],
    ['src/usage.mjs','scripts/usage.mjs'],
    ['src/review.mjs','scripts/review.mjs'],
    ['src/cache-audit.mjs','scripts/cache-audit.mjs'],
    ['src/conductor-config.mjs','scripts/conductor-config.mjs'],
    ['src/conductor-ai.mjs','scripts/conductor-ai.mjs'],
    ['src/conductor.mjs','scripts/conductor.mjs'],
    ['src/evidence.mjs','scripts/evidence.mjs'],
    ['src/agent-execution-policy.mjs','scripts/agent-execution-policy.mjs'],
    ['src/runtime-guard.mjs','scripts/runtime-guard.mjs'],
    ['src/check-gpu-renderer.mjs','scripts/check-gpu-renderer.mjs'],
    ['src/performance.mjs','scripts/performance.mjs'],
    ['src/performance-sample.mjs','scripts/performance-sample.mjs'],
    ['src/patch-iwsdk-gpu.mjs','scripts/patch-iwsdk-gpu.mjs'],
    ['src/cli-sync.mjs','scripts/cli-sync.mjs'],
    ['src/cli-sync-worker.mjs','scripts/cli-sync-worker.mjs'],
    ['src/smoke-suite.mjs','scripts/smoke-suite.mjs'],
    ['src/smoke-shards.mjs','scripts/smoke-shards.mjs'],
    ['templates/.codex/agents/feature_engineer.toml','.codex/agents/feature_engineer.toml'],
    ['templates/.claude/agents/feature-engineer.md','.claude/agents/feature-engineer.md'],
    ['templates/.opencode/agents/feature-engineer.md','.opencode/agents/feature-engineer.md']
  ];
  // Preflight the entire managed runner set before writing any files. A mixed
  // version (some scripts updated, others customized) can be worse than a
  // clean refusal, even if every overwritten file has a backup.
  const conflicts = [];
  for (const [from, to] of entries.filter(([, to]) => to.startsWith('scripts/'))) {
    const path = join(root, to), kind = fileKind(path);
    if (kind === 'other') {
      conflicts.push({ path, action: 'conflict', reason: 'Non-regular managed script preserved' });
      continue;
    }
    if (kind === 'missing') continue;
    const previous = readFileSync(path, 'utf8');
    const incoming = readFileSync(join(kitRoot, from), 'utf8');
    if (previous !== incoming && !forceManaged && manifest.managed[to] !== sha256(previous)) {
      conflicts.push({ path, action: 'conflict',
        reason: 'Locally modified or legacy runner preserved; review diff and use --force-managed to back up and replace explicitly' });
    }
  }
  if (conflicts.length) return conflicts; // No partial script or package updates.
  for (const [from,to] of entries) {
    const dest = join(root,to), source = join(kitRoot,from);
    const text = readFileSync(source,'utf8').replace("'./backends.mjs'","'./backends.mjs'");
    // Never overwrite preexisting user agent files.
    write(dest,text,to.startsWith('scripts/')?'managed-script':'new-only');
  }
  const contextPath = join(root, 'AGENT_CONTEXT.md');
  write(contextPath, readFileSync(join(kitRoot, 'templates/AGENT_CONTEXT.md'), 'utf8'), 'new-only');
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
  const base = detected.git ? (()=> {
    for(const b of ['dev','main','master']) {
      const r = importGit(root,b); if(r) return b;
    }
    return 'main';
  })() : 'main';
  const config=join(root,'iwsdk-agent-kit.config.json');
  write(config,JSON.stringify({version:2,baseBranch:base,backend:'codex',providerIsolation:'strict',maxConcurrency:2,agentExecution:{subagentsEnabled:false},detectedSDK:detected.sdk},null,2)+'\n','new-only');
  const scripts={mode:'node scripts/agents.mjs mode',subagents:'node scripts/agents.mjs subagents',plan:'node scripts/agents.mjs plan',start:'node scripts/agents.mjs start',status:'node scripts/agents.mjs status',conduct:'node scripts/agents.mjs conduct','conduct-status':'node scripts/agents.mjs conduct-status',evidence:'node scripts/agents.mjs evidence',usage:'node scripts/agents.mjs usage','cache-audit':'node scripts/cache-audit.mjs','review-prompt':'node scripts/agents.mjs review-prompt',checkpoint:'node scripts/agents.mjs checkpoint',handoff:'node scripts/agents.mjs handoff',retry:'node scripts/agents.mjs retry',collect:'node scripts/agents.mjs collect',integrate:'node scripts/agents.mjs integrate',publish:'node scripts/agents.mjs publish',cleanup:'node scripts/agents.mjs cleanup'};
  pkg.scripts ??= {};
  for(const [key,value] of Object.entries(scripts)) {
    const name='agents:'+key;
    if(pkg.scripts[name] && pkg.scripts[name]!==value) {actions.push({path:pkgPath,action:'conflict',reason:'Existing script '+name});continue;}
    pkg.scripts[name]=value;
  }
  const runtimeScripts = {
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
  for (const [name, value] of Object.entries(runtimeScripts)) {
    if (pkg.scripts[name] && pkg.scripts[name] !== value) { actions.push({path:pkgPath,action:'conflict',reason:'Existing script '+name}); continue; }
    pkg.scripts[name] = value;
  }
  write(pkgPath,JSON.stringify(pkg,null,2)+'\n');
  const nextManifest = JSON.stringify({ version: 1, managed: nextManaged }, null, 2) + '\n';
  if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== nextManifest) {
    actions.push({ path: manifestPath, action: existsSync(manifestPath) ? 'update' : 'create' });
    if (!dryRun) writeFileSync(manifestPath, nextManifest);
  }
  return actions;
}
import { spawnSync } from 'node:child_process';
function importGit(cwd,branch) {
  const result=spawnSync('git',['show-ref','--verify','--quiet','refs/heads/'+branch],{cwd});
  return result.status===0;
}
