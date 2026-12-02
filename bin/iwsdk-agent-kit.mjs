#!/usr/bin/env node
import { resolve } from 'node:path';
import { install } from '../src/install.mjs';
import { inspectProject } from '../src/doctor.mjs';
import { auditCacheConfig, formatCacheAudit } from '../src/cache-audit.mjs';
import { main as orchestrate } from '../src/orchestrator.mjs';
import { readAgentExecutionPolicy } from '../src/agent-execution-policy.mjs';
import { outputOptions, formatDoctor, formatInstall, lockfileUsesSSH, terminalText } from '../src/terminal.mjs';
const [command, ...args] = process.argv.slice(2);
const index = args.indexOf('--target');
const target = index < 0 ? process.cwd() : resolve(args[index + 1]);
const flags = index < 0 ? args : args.filter((_, i) => i !== index && i !== index + 1);
try {
  if (command === 'init') {
    const options = outputOptions(flags);
    const dryRun = flags.includes('--dry-run');
    const result = install(target, { dryRun, forceManaged: flags.includes('--force-managed') });
    console.log(options.json ? JSON.stringify(result, null, 2) : formatInstall(result, target, { ...options, dryRun }));
    if (result.some(item => item.action === 'conflict')) process.exitCode = 2;
  } else if (command === 'doctor') {
    const options = outputOptions(flags);
    const info = inspectProject(target);
    console.log(options.json ? JSON.stringify(info, null, 2) : formatDoctor(info, {
      ...options, subagentsEnabled: readAgentExecutionPolicy(target).subagentsEnabled, sshLock: lockfileUsesSSH(target),
    }));
  }
  else if (command === 'cache-audit') {
    const report = auditCacheConfig(target);
    console.log(flags.includes('--json') ? JSON.stringify(report, null, 2) : formatCacheAudit(report));
  }
  else if (command === 'batch') await orchestrate(flags, target);
  else if (!command || command === '--help' || command === '-h') console.log('iwsdk-agent-kit init [--dry-run] [--force-managed] [--pretty|--verbose|--json] [--no-color] | doctor [--pretty|--verbose|--json] [--no-color] | cache-audit [--json] | batch mode|subagents|plan|start|conduct|conduct-status|status|usage|evidence|review-prompt|checkpoint|handoff|retry|collect|integrate|publish|cleanup (cross-provider: --allow-cross-provider BACKEND --approve)');
  else throw Error('Unknown command: ' + command);
} catch (error) { console.error(terminalText(error.message)); process.exitCode = 1; }
