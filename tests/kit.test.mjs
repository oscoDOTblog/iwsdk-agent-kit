import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { backendName, workerInvocation } from '../src/backends.mjs';
import { parseBatch } from '../src/orchestrator.mjs';
test('doctor reports capabilities without changing them', () => {
  const dir=mkdtempSync(join(tmpdir(),'iwsdk-doctor-'));
  writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{build:'vite build'},dependencies:{'@iwsdk/core':'1.1.0'}}));
  writeFileSync(join(dir,'iwsdk.config.json'),JSON.stringify({world:{features:{physics:false,grabbing:true}}}));
  const info=inspectProject(dir);
  assert.equal(info.capabilities.grabbing,true);
  assert.equal(info.capabilities.physics,false);
  assert.equal(info.scripts.build,'vite build');
});
test('installer preserves existing agent instructions and is idempotent', () => {
  const dir=mkdtempSync(join(tmpdir(),'iwsdk-install-'));
  writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));
  writeFileSync(join(dir,'AGENTS.md'),'# My custom project rules\n');
  writeFileSync(join(dir,'CLAUDE.md'),'# Claude project rules\n');
  const preview=install(dir,{dryRun:true});
  assert.ok(preview.some(x=>x.action==='create'));
  install(dir);
  const first=readFileSync(join(dir,'AGENTS.md'),'utf8');
  assert.match(first,/My custom project rules/);
  assert.match(first,/iwsdk-agent-kit:start/);
  assert.match(first,/iwsdk-runtime skill/);
  const block=first.slice(first.indexOf('iwsdk-agent-kit:start'),first.indexOf('iwsdk-agent-kit:end'));
  assert.ok(block.length<2000,'every session loads this section, so procedures belong in skills ('+block.length+' chars)');
  for (const skills of ['.claude/skills','.agents/skills']) {
    const runtime=readFileSync(join(dir,skills,'iwsdk-runtime','SKILL.md'),'utf8');
    assert.match(runtime,/^---\nname: iwsdk-runtime\ndescription: /);
    assert.match(runtime,/IWSDK_RUNTIME_SCOPE=workspace/);
    assert.match(runtime,/iwsdk-agent-kit\/cli-sync/);
    assert.match(readFileSync(join(dir,skills,'iwsdk-perf','SKILL.md'),'utf8'),/npm run perf -- daily/);
  }
  assert.equal(existsSync(join(dir,'scripts')),false,'the runner stays in node_modules');
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts.runtime,'iwsdk-agent-kit runtime');
  install(dir);
  assert.equal(readFileSync(join(dir,'AGENTS.md'),'utf8'),first);
  assert.equal(JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).scripts.agents,'iwsdk-agent-kit batch');
});
test('backends are explicit and batch configuration validates', () => {
  assert.equal(backendName(),'codex');
  assert.throws(()=>backendName('bad'),/Unsupported/);
  const f={worktree:'/tmp/feature',attemptDirectory:'/tmp/logs',gitDir:'/tmp/git/worktrees/feature',branch:'agent/first'};
  for(const backend of ['codex','claude','opencode']) assert.ok(workerInvocation(backend,f,'/tmp/git','Implement').command);
  const batch=parseBatch({id:'sample',features:[{id:'first',description:'Build feature',owns:['src/feature/'],acceptance:['Works'],interfaces:'none',contentChanges:false,runtimeRequired:false}]});
  assert.equal(batch.backend,'codex');
});
test('CLAUDE.md that already loads AGENTS.md is not given a second copy of the kit section', () => {
  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), 'iwsdk-claude-md-'));
    writeFileSync(join(dir, 'package.json'), '{"name":"claude-md"}');
    writeFileSync(join(dir, 'AGENTS.md'), '# Project\n');
    return dir;
  };
  const sections = text => text.split('iwsdk-agent-kit:start').length - 1;
  // IWSDK 1.0+ layout: CLAUDE.md is a one-line import.
  const imported = fresh();
  writeFileSync(join(imported, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.ok(!install(imported).some(x => x.action === 'conflict'));
  assert.equal(readFileSync(join(imported, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  assert.equal(sections(readFileSync(join(imported, 'AGENTS.md'), 'utf8')), 1);
  // A section an older kit wrote next to the import is removed (and backed up), keeping the user's own lines.
  writeFileSync(join(imported, 'CLAUDE.md'), '@AGENTS.md\n\nMy Claude note\n\n<!-- iwsdk-agent-kit:start -->\nold\n<!-- iwsdk-agent-kit:end -->\n');
  const cleaned = install(imported);
  assert.ok(cleaned.some(x => x.path.endsWith('CLAUDE.md') && x.action === 'backup'));
  assert.equal(readFileSync(join(imported, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n\nMy Claude note\n');
  // Linked layout: no conflict, and the link is left as it is.
  const linked = fresh();
  symlinkSync('AGENTS.md', join(linked, 'CLAUDE.md'));
  assert.ok(!install(linked).some(x => x.action === 'conflict'));
  assert.ok(lstatSync(join(linked, 'CLAUDE.md')).isSymbolicLink());
  assert.equal(sections(readFileSync(join(linked, 'CLAUDE.md'), 'utf8')), 1);
  // A link somewhere else is still never followed.
  const elsewhere = fresh();
  writeFileSync(join(elsewhere, 'other.md'), 'keep\n');
  symlinkSync('other.md', join(elsewhere, 'CLAUDE.md'));
  assert.ok(install(elsewhere).some(x => x.path.endsWith('CLAUDE.md') && x.action === 'conflict'));
  assert.equal(readFileSync(join(elsewhere, 'other.md'), 'utf8'), 'keep\n');
  // Kit 0.6 wrote a CLAUDE.md holding only its section: it becomes the import (backed up), so Claude reads AGENTS.md.
  const only = fresh();
  writeFileSync(join(only, 'CLAUDE.md'), '<!-- iwsdk-agent-kit:start -->\nold guidance\n<!-- iwsdk-agent-kit:end -->\n');
  assert.ok(install(only).some(x => x.path.endsWith('CLAUDE.md') && x.action === 'backup'));
  assert.equal(readFileSync(join(only, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  // With the project's own lines next to it, the section is updated in place instead.
  const mixed = fresh();
  writeFileSync(join(mixed, 'CLAUDE.md'), '# Claude rules\n\n<!-- iwsdk-agent-kit:start -->\nold guidance\n<!-- iwsdk-agent-kit:end -->\n');
  install(mixed);
  assert.match(readFileSync(join(mixed, 'CLAUDE.md'), 'utf8'), /# Claude rules[\s\S]*iwsdk-runtime skill/);
  // No CLAUDE.md yet: create the same one-line import IWSDK uses.
  const missing = fresh();
  install(missing);
  assert.equal(readFileSync(join(missing, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
});
test('workers get a workspace-scoped runtime, and their own port only when the project names its port env var', async () => {
  const { workerRuntime } = await import('../src/orchestrator.mjs');
  const { workerEnvironment } = await import('../src/backends.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'iwsdk-worker-runtime-'));
  const state = { features: [{ status: 'running', runtime: { port: 8101 } }, { status: 'pending' }] };
  assert.deepEqual(await workerRuntime(dir, state), { scope: 'workspace', portEnv: null, port: null });
  writeFileSync(join(dir, 'iwsdk-agent-kit.config.json'), JSON.stringify({ verification: { portEnv: 'MY_DEV_PORT' } }));
  const runtime = await workerRuntime(dir, state);
  assert.equal(runtime.portEnv, 'MY_DEV_PORT');
  assert.ok(runtime.port > 8101, 'a running worker keeps its port');
  const env = workerEnvironment('claude', { CLAUDECODE: '1', PATH: '/bin' }, runtime);
  assert.equal(env.IWSDK_RUNTIME_SCOPE, 'workspace');
  assert.equal(env.MY_DEV_PORT, String(runtime.port));
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(workerEnvironment('codex', {}, { scope: 'workspace', portEnv: null, port: null }).IWSDK_RUNTIME_SCOPE, 'workspace');
  assert.equal(workerEnvironment('codex', {}).IWSDK_RUNTIME_SCOPE, undefined, 'preflight checks get no runtime');
  // The shard driver reads the same setting (or its older smokeShards.portEnv spelling).
  const { portEnvFrom } = await import('../src/ports.mjs');
  assert.equal(portEnvFrom({ verification: { smokeShards: { portEnv: 'OLD' } } }), 'OLD');
  assert.equal(portEnvFrom({ verification: { portEnv: 'NEW', smokeShards: { portEnv: 'OLD' } } }), 'NEW');
});
test('Claude workers may run their own runtime commands but nothing broader', () => {
  const args = workerInvocation('claude', { worktree: '/tmp/w', attemptDirectory: '/tmp/a' }, '/tmp/git', 'Task').args;
  const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools'));
  for (const rule of ['Bash(npm run runtime -- dev *)', 'Bash(npm run runtime -- smoke node scripts/*)']) assert.ok(allowed.includes(rule), rule);
  // smoke launches any command, so a bare wildcard would allow `smoke git push`.
  assert.ok(!allowed.includes('Bash(npm run runtime -- smoke *)'));
  const role = readFileSync(new URL('../templates/.opencode/agents/feature-engineer.md', import.meta.url), 'utf8');
  assert.match(role, /"npm run runtime -- smoke node scripts\/\*": allow/);
  assert.doesNotMatch(role, /runtime -- smoke \*"/);
  assert.ok(!allowed.some(rule => /recover|perf|Bash\(npm run \*\)/.test(rule)));
});

test('Codex workers get explicit Git grants instead of the legacy sandbox', async () => {
  const { codexWritableRoots, codexWriteProbe } = await import('../src/codex-sandbox.mjs');
  const f = { worktree: '/tmp/w', attemptDirectory: '/tmp/a', gitDir: '/repo/.git/worktrees/w1', branch: 'agent/first' };
  assert.deepEqual(codexWritableRoots(f, '/repo/.git'), ['/repo/.git/worktrees/w1', '/repo/.git/objects',
    '/repo/.git/refs/heads/agent', '/repo/.git/logs/refs/heads/agent']);
  const args = workerInvocation('codex', f, '/repo/.git', 'Task').args;
  // workspace-write keeps every .git read-only, so a linked worktree could not write its index.lock.
  assert.ok(!args.includes('--sandbox') && !args.includes('--add-dir'));
  assert.ok(args.includes('default_permissions="iwsdk-worker"'));
  assert.ok(args.some(a => a.startsWith('permissions.iwsdk-worker={extends=":workspace",filesystem={"/repo/.git/worktrees/w1"="write"')));
  assert.throws(() => workerInvocation('codex', { worktree: '/tmp/w', attemptDirectory: '/tmp/a' }, '/repo/.git', 'Task'), /Git directory/);
  const probe = codexWriteProbe(f, '/repo/.git');
  assert.equal(probe.args[0], 'sandbox');
  assert.deepEqual(probe.args.slice(-4), codexWritableRoots(f, '/repo/.git'));
});
test('the Codex grant paths are the ones a linked worktree commit writes', async () => {
  const { codexWritableRoots } = await import('../src/codex-sandbox.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'kit-grants-'));
  const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const main = join(dir, 'main'); mkdirSync(main);
  g(main, 'init', '-q', '-b', 'main'); g(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
  // A taken worktree name makes Git suffix the linked worktree's directory, so the runner must ask Git.
  mkdirSync(join(main, '.git', 'worktrees', 'wt'), { recursive: true });
  const wt = join(dir, 'wt'); g(main, 'worktree', 'add', '-q', '-b', 'agent/first', wt);
  const f = { gitDir: g(wt, 'rev-parse', '--path-format=absolute', '--git-dir'), branch: 'agent/first' };
  assert.notEqual(f.gitDir, join(main, '.git', 'worktrees', 'wt'));
  const roots = codexWritableRoots(f, join(main, '.git'));
  writeFileSync(join(wt, 'x'), 'x'); g(wt, 'add', 'x'); g(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x');
  const written = [join(f.gitDir, 'index'), join(main, '.git', 'refs', 'heads', 'agent', 'first'),
    join(main, '.git', 'logs', 'refs', 'heads', 'agent', 'first')];
  for (const path of written) assert.ok(existsSync(path) && roots.some(root => path.startsWith(root + '/')), path);
  rmSync(dir, { recursive: true, force: true });
});
test('OpenCode workers run a private server and end flags before the prompt', () => {
  const args = workerInvocation('opencode', { worktree: '/tmp/w', attemptDirectory: '/tmp/a' }, '/tmp/git', '---\nrole').args;
  assert.ok(args.includes('--standalone'));
  assert.deepEqual(args.slice(-2), ['--', '---\nrole'], 'a prompt starting with --- must not parse as a flag');
});
