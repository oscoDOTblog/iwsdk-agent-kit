#!/usr/bin/env node
// Every kit command runs from node_modules through this entry point. `init` adds three npm aliases to the project:
// `npm run agents -- <command>`, `npm run runtime -- <command>` and `npm run perf -- <command>`.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { readAgentExecutionPolicy } from '../src/agent-execution-policy.mjs';
import { outputOptions, doctorWarnings, formatDoctor, formatInstall, terminalText } from '../src/terminal.mjs';

export const HELP = `iwsdk-agent-kit <command>

Setup
  init [--dry-run] [--force-managed] [--pretty|--verbose|--json] [--no-color]
  doctor [--pretty|--verbose|--json] [--no-color]

Feature batches: batch <command>, or npm run agents -- <command>
  mode | subagents enable --approve | subagents disable
  plan FILE [--backend B] | status ID | start ID --approve | retry ID FEATURE --approve
  checkpoint ID [FEATURE] | handoff ID FEATURE --backend B --approve
  collect ID | integrate ID --approve | publish ID --approve | cleanup ID --approve
  usage ID [--json] | review-prompt ID FEATURE
  evidence ID [FEATURE N --status passed --kind test|runtime|review --artifact FILE --note TEXT --approve]
  conduct ID --approve | conduct-status ID      Conductor Mode (AI planner/verifier: experimental)
  Another provider for one command: --allow-cross-provider BACKEND --approve

Runtime: runtime <command>, or npm run runtime -- <command>
  status | recover --approve | gpu | patch-gpu
  dev up|down|restart|status
  smoke COMMAND...      guarded, needs this worktree's server and a hardware GPU
  run [--require-server] [--gpu-check] [--require-hardware] [--wait-ms N] -- COMMAND...
  shards [--shards=N] [--tier=NAME] [--keep-up]

Performance: perf <command>, or npm run perf -- <command>
  daily --profile P --scenario S --build dev [--uncontended] [--note TEXT]
  quest --profile P --scenario S --build dev|production --log FILE [--uncontended] [--note TEXT]
  report

Other
  cache-audit [--json]  experimental
  --target DIR          run the command for another project folder (before a command that smoke or run wraps)`;

const bin = fileURLToPath(import.meta.url);
/** Guarded flags for each `runtime` shorthand; everything else goes to the runtime guard unchanged. */
const SMOKE = ['run', '--require-server', '--gpu-check', '--require-hardware', '--'];

/**
 * Index of the kit's own --target. Anything after `runtime smoke` or a `--` separator is a command the kit only
 * launches, so a --target in there belongs to that command.
 */
function targetIndex(command, args) {
  const index = args.indexOf('--target');
  if (index < 0) return -1;
  const separator = args.indexOf('--');
  if (separator >= 0 && separator < index) return -1;
  if (command === 'runtime') {
    const smoke = args.indexOf('smoke');
    if (smoke >= 0 && index > smoke + 1) return -1;
  }
  return index;
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...args] = argv;
  const index = targetIndex(command, args);
  const target = index < 0 ? process.cwd() : resolve(args[index + 1]);
  const flags = index < 0 ? args : args.filter((_, i) => i !== index && i !== index + 1);
  if (command === 'init') {
    const options = outputOptions(flags);
    const dryRun = flags.includes('--dry-run');
    const result = install(target, { dryRun, forceManaged: flags.includes('--force-managed') });
    console.log(options.json ? JSON.stringify(result, null, 2) : formatInstall(result, target, { ...options, dryRun }));
    return result.some(item => item.action === 'conflict') ? 2 : 0;
  }
  if (command === 'doctor') {
    const options = outputOptions(flags);
    const info = inspectProject(target);
    console.log(options.json ? JSON.stringify({ ...info, warnings: doctorWarnings(info) }, null, 2) : formatDoctor(info, {
      ...options, subagentsEnabled: readAgentExecutionPolicy(target).subagentsEnabled,
    }));
    return 0;
  }
  if (command === 'cache-audit') {
    const { auditCacheConfig, formatCacheAudit } = await import('../src/cache-audit.mjs');
    const report = auditCacheConfig(target);
    console.log(flags.includes('--json') ? JSON.stringify(report, null, 2) : formatCacheAudit(report));
    return 0;
  }
  if (command === 'batch') {
    const { main: orchestrate } = await import('../src/orchestrator.mjs');
    await orchestrate(flags, target);
    return 0;
  }
  if (command === 'runtime' || command === 'perf') {
    // The guard and trackers work on the current directory, which is the worktree they protect.
    if (index >= 0) process.chdir(target);
    const [action, ...rest] = flags;
    if (command === 'runtime') {
      if (action === 'patch-gpu') {
        const { patchGpu } = await import('../src/patch-iwsdk-gpu.mjs');
        console.log('patch-gpu: ' + patchGpu().message);
        return 0;
      }
      if (action === 'shards') {
        const { main: shards } = await import('../src/smoke-shards.mjs');
        return await shards(rest);
      }
      const { main: guard } = await import('../src/runtime-guard.mjs');
      return await guard(action === 'smoke' ? [...SMOKE, ...rest] : flags);
    }
    if (action === 'daily') {
      // A capture must hold this worktree's runtime lease for its whole 60 seconds.
      const { main: guard } = await import('../src/runtime-guard.mjs');
      return await guard(['run', '--require-server', '--', process.execPath, bin, 'perf', 'capture', ...rest]);
    }
    const { main: performance } = await import('../src/performance.mjs');
    await performance(flags);
    return 0;
  }
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP);
    return 0;
  }
  throw Error('Unknown command: ' + command + '. Run iwsdk-agent-kit --help.');
}

// npm runs bins through a symlink in node_modules/.bin, so compare real paths.
const entry = (() => { try { return realpathSync(process.argv[1]); } catch { return null; } })();
if (entry === realpathSync(bin)) {
  main().then(code => { process.exitCode = code ?? 0; })
    .catch(error => { console.error(terminalText(error.message)); process.exitCode = 1; });
}
