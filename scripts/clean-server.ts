// `pnpm clean-server` looks after the shared server's disk.
//
//   pnpm clean-server            list what would be removed, and what needs a person. Writes nothing.
//   pnpm clean-server --apply    remove the listed items
//   pnpm clean-server --check    ends 1 if the disk is over 85% full or anything needs a person
//
// It removes only verify-julia run folders and named test temp folders (`TEMP_PREFIXES` in
// clean-server-plan.ts), untouched for 2 days. Worktrees, session folders and scratch folders are
// only listed: a person removes them after checking that their work is on GitHub. It ends 1 when
// something needs a person and 2 when it could not read what it needed.
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, parseArgs, sessionPrefixes, size, type Mode } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { scratchDir } from './scratch-dir.mjs';

const config: Config = {
  repo: process.cwd(),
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
    section('Needs a human', planned.needsHuman);
    section('Could not read', planned.unreadable);
    return before.warning || planned.needsHuman.length ? 1 : planned.unreadable.length ? 2 : 0;
  }
  console.log(mode === 'apply' ? 'Listed for removal:' : 'Would remove:');
  for (const target of planned.targets) console.log(`  ${size(target.bytes)}  ${target.path} (${target.age})`);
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
