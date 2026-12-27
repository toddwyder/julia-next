// `pnpm clean-server` looks after the shared server's disk.
//
//   pnpm clean-server            list what would be removed, and what needs a person. Writes nothing.
//   pnpm clean-server --apply    remove the listed items
//   pnpm clean-server --check    ends 1 if the disk is too full or something is overdue for a person
//
// It removes, after 2 days untouched: verify-julia run folders that no run.json names, and worktrees under the T3
// worktree folder that hold nothing else and whose commits GitHub shows it has: every commit its
// HEAD reflog and ORIG_HEAD name, and either a branch whose merged or closed pull request ends at
// its HEAD, or a detached HEAD on GitHub's main, in a pull request or at a branch tip. Everything
// else is only listed. It ends 1 when something needs a person (with --check,
// only for lines older than 3 days, or a disk over 85% full or under 10 GB free) and 2 when it
// could not read what it needed.
import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, ghCommand, ghEnvironment, parseArgs, parsePulls, sessionPrefixes, size, type Mode } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { scratchDir } from './scratch-dir.mjs';

const gh = (args: string[], env: Record<string, string | undefined>) =>
  execFileSync('gh', args, { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });

const config: Config = {
  repo: process.cwd(),
  origin: ['https://github.com/toddwyder/julia-next.git', 'https://github.com/toddwyder/julia-next', 'git@github.com:toddwyder/julia-next.git'],
  pulls: () => {
    const { args, env } = ghCommand(process.env);
    return parsePulls(gh(args, env));
  },
  ask: path => JSON.parse(gh(['api', path], ghEnvironment(process.env))),
  worktreeHome: join(homedir(), '.t3', 'worktrees', 'julia-next'),
  tmp: '/tmp',
  sessions: `/tmp/claude-${process.getuid!()}`,
  sessionPrefixes: sessionPrefixes(homedir(), scratchDir),
  scratch: scratchDir,
};

const section = (title: string, lines: string[]) => {
  if (lines.length) console.log(`\n${title}:\n${lines.map(line => `  ${line}`).join('\n')}`);
};

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

function main(mode: Mode): number {
  const before = diskNow();
  const planned = plan(config);
  if (mode === 'check') {
    console.log(before.warning ?? before.summary);
    const overdue = planned.needsHuman.filter(line => !planned.fresh.includes(line));
    section('Needs a human (older than 3 days)', overdue);
    section('Could not read', planned.unreadable);
    return before.warning || overdue.length ? 1 : planned.unreadable.length ? 2 : 0;
  }
  console.log(mode === 'apply' ? 'Listed for removal:' : 'Would remove:');
  for (const target of planned.targets) console.log(`  ${size(target.bytes)}  ${target.path} (${target.age}, ${target.worktree ? 'worktree: ' : ''}${target.why})`);
  console.log(`Total: ${planned.targets.length} item(s), about ${size(planned.targets.reduce((sum, target) => sum + target.bytes, 0))}`);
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
