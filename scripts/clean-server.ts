// `pnpm clean-server` removes what builder agents leave behind on the shared server.
//
//   pnpm clean-server            list what would be removed and how much space that frees
//   pnpm clean-server --apply    remove it
//   pnpm clean-server --check    only say whether the disk is too full
//
// It touches four things and nothing else: worktrees of this repo, /tmp/julia-* folders, session
// folders of Julia worktrees that are gone, and verify-julia runs older than 2 days. It ends 1
// when something needs a person (or, with --check, when the disk is too full) and 2 when it
// could not read what it needed.
import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, gb, ghCommand, parseArgs, parsePulls, sessionPrefixes, type Mode } from './clean-server-plan.ts';
import { apply, plan, type Config, type Plan } from './clean-server-run.ts';
import { scratchDir } from './scratch-dir.mjs';

const config: Config = {
  repo: process.cwd(),
  origin: ['https://github.com/toddwyder/julia-next.git', 'https://github.com/toddwyder/julia-next', 'git@github.com:toddwyder/julia-next.git'],
  worktreeRoots: [join(homedir(), '.t3', 'worktrees', 'julia-next'), scratchDir, '/tmp'],
  tmp: '/tmp',
  sessions: `/tmp/claude-${process.getuid!()}`,
  sessionPrefixes: sessionPrefixes(homedir(), scratchDir),
  scratch: scratchDir,
  pulls: () => {
    const { args, env } = ghCommand(process.env);
    return parsePulls(execFileSync('gh', args, { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }));
  },
};

const section = (title: string, lines: string[]) => {
  if (lines.length) console.log(`\n${title}:\n${lines.map(line => `  ${line}`).join('\n')}`);
};

function report(result: Plan, mode: Mode) {
  console.log(mode === 'apply' ? 'Listed for removal:' : 'Would remove:');
  for (const target of result.targets) console.log(`  ${gb(target.bytes)}  ${target.kind}: ${target.path} (${target.why})`);
  const total = result.targets.reduce((sum, target) => sum + target.bytes, 0);
  console.log(`Total: ${result.targets.length} item(s), about ${gb(total)}`);
  section('Kept', result.kept);
}

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

function main(mode: Mode): number {
  const before = diskNow();
  if (mode === 'check') {
    console.log(before.warning ?? before.summary);
    return before.warning ? 1 : 0;
  }
  const planned = plan(config);
  report(planned, mode);
  const result = mode === 'apply' ? apply(config, planned) : planned;
  section('Needs a human', result.needsHuman);
  section('Could not read', result.unreadable);
  console.log(mode === 'apply' ? `\nBefore: ${before.summary}\nAfter:  ${diskNow().summary}` : `\n${before.summary}. Nothing was removed; run with --apply to remove.`);
  return result.unreadable.length ? 2 : result.needsHuman.length ? 1 : 0;
}

try {
  process.exitCode = main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
