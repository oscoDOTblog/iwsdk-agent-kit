import { basename, relative, resolve } from 'node:path';
import { sdkOutsideTested, TESTED_IWSDK } from './doctor.mjs';

// Sanitize project-controlled text before displaying it on a terminal.
export const terminalText = value => String(value ?? 'unknown').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const title = value => terminalText(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/\b[A-Z][a-z]+/g, word => word.toLowerCase()).replace(/^./, s => s.toUpperCase());
const names = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode' };
const provider = value => Object.hasOwn(names, value) ? names[value] : terminalText(value);
const actionTypes = ['create', 'update', 'remove', 'backup', 'unchanged', 'conflict'];
function counts(actions) {
  const out = Object.fromEntries(actionTypes.map(key => [key, 0]));
  for (const a of actions) if (Object.hasOwn(out, a.action)) out[a.action]++;
  return out;
}
export function outputOptions(flags, stream = process.stdout, env = process.env) {
  const json = flags.includes('--json');
  const pretty = flags.includes('--pretty') || flags.includes('--verbose');
  if (json && pretty) throw new Error('--json cannot be combined with --pretty or --verbose');
  return {
    json: json || (!pretty && !stream.isTTY),
    verbose: flags.includes('--verbose'),
    color: !!stream.isTTY && !Object.hasOwn(env, 'NO_COLOR') && env.TERM !== 'dumb' && !flags.includes('--no-color'),
  };
}
function styles(color) {
  const paint = code => value => color ? '\x1b[' + code + 'm' + value + '\x1b[0m' : value;
  return { accent: paint('1;35'), good: paint('32'), warn: paint('33'), dim: paint('2'), heading: paint('1') };
}
/** What `doctor` warns about, for both the readable report and the JSON one. */
export function doctorWarnings(info) {
  const policy = info.providerPolicy ?? {}, warnings = [];
  if (policy.warning) warnings.push(terminalText(policy.warning));
  if (policy.coordinator && policy.configuredBackend && policy.coordinator.backend !== policy.configuredBackend)
    warnings.push('Backend mismatch: ' + provider(policy.configuredBackend) + ' vs ' + provider(policy.coordinator.backend) + '. Worker launches are blocked without explicit authorization. Choose the intended backend or auto in project config.');
  if (info.legacyRunner) warnings.push('Runner copies or agents:* npm scripts from kit 0.6 or earlier found. Preview the move to the node_modules runner with init --dry-run, then run init.');
  const untested = sdkOutsideTested(info.sdkVersion);
  if (untested) warnings.push('IWSDK ' + terminalText(info.sdkVersion) + ' is ' + untested + ' than the versions this kit was tested with (' + TESTED_IWSDK.min + ' to ' + TESTED_IWSDK.max + '). It may still work; check the runtime commands first'
    + (untested === 'newer' ? ', or look for a kit update with npm update iwsdk-agent-kit.' : '.'));
  if (!info.manifest || typeof info.manifest !== 'object') warnings.push('IWSDK manifest not found or unreadable; capabilities are unknown.');
  return warnings;
}
export function formatDoctor(info, { color = false, verbose = false, subagentsEnabled = false } = {}) {
  const s = styles(color), manifest = info.manifest && typeof info.manifest === 'object' ? info.manifest : null;
  const policy = info.providerPolicy ?? {}, xr = manifest?.world?.xr;
  const lines = [s.accent('◆ IWSDK Agent Kit'), s.dim('  Project diagnostics'), '', s.heading('PROJECT')];
  const field = (key, value) => lines.push('  ' + key.padEnd(20) + terminalText(value));
  field('Project', basename(info.root));
  field('IWSDK', info.sdk?.['@iwsdk/core'] ?? 'not detected');
  field('Node.js', info.node);
  field('Language', info.language);
  field('Git', info.git ? 'detected' : 'not detected');
  field('XR mode', typeof xr?.mode === 'string' ? xr.mode.toUpperCase() : 'unknown');
  field('Emulator', manifest?.dev?.emulator?.device ?? 'unknown');
  lines.push('', s.heading('CAPABILITIES'));
  const caps = { ...(xr?.features ?? {}), ...(info.capabilities && typeof info.capabilities === 'object' ? info.capabilities : {}) };
  const enabled = Object.entries(caps).filter(([,v]) => v === true).map(([k])=>title(k));
  const disabled = Object.entries(caps).filter(([,v]) => v === false).map(([k])=>title(k));
  const other = Object.entries(caps).filter(([,v])=>v && typeof v === 'object').map(([k])=>title(k));
  lines.push('  ' + s.good('✓') + ' Enabled:  ' + (enabled.join(', ') || 'none reported'));
  lines.push('  ' + s.dim('–') + ' Disabled: ' + (disabled.join(', ') || 'none reported'));
  if (other.length) lines.push('  Configured: ' + other.join(', '));
  lines.push('', s.heading('AGENT POLICY'));
  field('Execution', subagentsEnabled ? 'Delegation enabled (approval required)' : 'Solo (no extra workers)');
  field('Backend', policy.auto ? 'auto → ' + (policy.configuredBackend ? provider(policy.configuredBackend) : 'unresolved') : provider(policy.configuredBackend));
  field('Coordinator', policy.coordinator ? provider(policy.coordinator.backend) : 'Not detected');
  field('Provider isolation', policy.mode);
  field('Conductor', !info.conductor?.enabled ? 'Disabled' : info.conductor.aiPlanning || info.conductor.aiVerification
    ? 'Enabled (AI planner/verifier experimental)' : 'Enabled (deterministic)');
  const warnings = doctorWarnings(info);
  if (warnings.length) {
    lines.push('', s.heading('WARNINGS'));
    for (const warning of warnings) lines.push('  ' + s.warn('!') + ' ' + warning);
  }
  if (verbose) {
    lines.push('', s.heading('DETAILS'));
    field('Root', info.root);
    for (const [k,v] of Object.entries(info.sdk ?? {})) lines.push('  ' + terminalText(k) + ': ' + terminalText(v));
    lines.push('  Scripts:');
    for (const k of Object.keys(info.scripts ?? {})) lines.push('    npm run ' + terminalText(k));
    for (const note of info.notes ?? []) lines.push('  ' + terminalText(note));
  }
  lines.push('', warnings.length ? s.warn('! Diagnostics complete with warnings') : s.good('✓ Diagnostics complete'),
    s.dim('  Use --verbose for details or --json for the full report.'));
  return lines.join('\n');
}
const groups = [
  ['Old runner copies', path => path.startsWith('scripts/')],
  ['Agent definitions', path => /^\.(codex|claude|opencode)\/agents\//.test(path)],
  ['Agent skills', path => /^\.(claude|agents)\/skills\//.test(path)],
  ['Project context', path => path === 'AGENT_CONTEXT.md'],
  ['Managed instructions', path => ['AGENTS.md','CLAUDE.md'].includes(path)],
  ['Project configuration', path => path === 'iwsdk-agent-kit.config.json'],
  ['Package scripts', path => path === 'package.json'],
  ['Installer metadata', path => ['.gitignore','.iwsdk-agent-kit.manifest.json'].includes(path)],
  ['Other files', () => true],
];
const pathFrom = (root, path) => relative(resolve(root), resolve(path)).split('\\').join('/');
const countText = (c, dryRun) => actionTypes.filter(key => c[key]).map(key => c[key] + ' ' + ({
  create: dryRun ? 'to create' : 'created', update: dryRun ? 'to update' : 'updated', remove: dryRun ? 'to remove' : 'removed',
  backup: dryRun ? 'planned backups' : 'backup records', unchanged: 'unchanged', conflict: 'conflicts',
})[key]).join(' · ');
export function formatInstall(actions, root, { color = false, verbose = false, dryRun = false } = {}) {
  const s = styles(color), total = counts(actions);
  const lines = [s.accent('◆ IWSDK Agent Kit'), s.dim('  ' + (dryRun ? 'Installation preview — no files written' : 'Installation report')), '',
    '  Project: ' + terminalText(basename(root)), '', s.heading('CHANGES')];
  const buckets = new Map(groups.map(([name]) => [name, []]));
  for (const a of actions) {
    const path = pathFrom(root, a.path);
    const group = groups.find(([,match])=>match(path))[0];
    buckets.get(group).push(a);
  }
  for (const [name, items] of buckets) {
    if (!items.length) continue;
    const c = counts(items);
    const status = c.conflict ? s.warn('!') : c.create || c.update || c.remove ? (dryRun ? s.dim('→') : s.good('✓')) : s.dim('–');
    lines.push('  ' + status + ' ' + name.padEnd(23) + countText(c, dryRun));
  }
  if (verbose) {
    lines.push('', s.heading('FILE OPERATIONS'));
    for (const a of actions) {
      lines.push('  ' + terminalText(a.action).padEnd(10) + terminalText(pathFrom(root,a.path)));
      if (a.backup) lines.push('    Backup: ' + terminalText(pathFrom(root,a.backup)));
    }
  }
  if (total.conflict) {
    lines.push('', s.heading('CONFLICTS — review before retrying'));
    for (const a of actions.filter(a=>a.action==='conflict'))
      lines.push('  ' + s.warn('!') + ' ' + terminalText(pathFrom(root,a.path)) + ': ' + terminalText(a.reason ?? 'review required'));
  }
  lines.push('', s.heading('SUMMARY'), '  ' + (countText(total,dryRun) || 'No file operations'));
  if (total.backup) lines.push('  ' + s.dim('Backup location: .iwsdk-agent-kit-backups/'));
  lines.push('');
  if (total.conflict) lines.push(s.warn(dryRun ? '! Preview contains conflicts' : '! Installation reported conflicts — inspect before using the runner'));
  else if (dryRun) lines.push(s.good('✓ Preview complete — no files written'));
  else if (!total.create && !total.update && !total.remove) lines.push(s.good('✓ No updates needed'));
  else lines.push(s.good('✓ Installation complete'));
  lines.push(s.dim('  No AI workers launched.'), s.dim('  Use --verbose for file details or --json for the complete action list.'));
  return lines.join('\n');
}
