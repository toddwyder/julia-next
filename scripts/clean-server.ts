// `pnpm clean-server` looks after the shared server's disk.
//
//   pnpm clean-server                        list what would be removed, and what needs a person. Writes nothing.
//   pnpm clean-server --apply                remove the listed items
//   pnpm clean-server --apply --after-merge  the same, run after every merge: ends 0 unless the clean itself failed
//   pnpm clean-server --check                ends 1 if the disk is too full, something is overdue for a
//                                            person, or the disk alert has stopped
//
// It removes, after 2 days untouched: verify-julia run folders that no run.json names, and worktrees under the T3
// worktree folder that hold nothing else and whose commits GitHub shows it has: every commit its
// HEAD reflog and ORIG_HEAD name, and either a branch whose merged or closed pull request ends at
// its HEAD, or a detached HEAD on GitHub's main, in a pull request or at a branch tip.
// `clean-server-scratch.ts` says what else it removes and when. Everything else is only listed.
// It ends 1 when something needs a person (with --check, only for lines older than 3 days, or a disk
// over 85% full or under 10 GB free) and 2 when it could not read what it needed.
//
// Every `--apply` leaves what it did in `~/.local/state/julia-disk`: `cleaner.json` for the last run
// and `events.log`, one line for the start, the end, and each thing removed or kept and why. The disk
// alert, `disk-alert.ts`, reads it and tells Todd's phone when a run failed.
import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, ghCommand, ghEnvironment, parseArgs, parsePulls, sessionPrefixes, size, type Mode } from './clean-server-plan.ts';
import { alertProblem, record, type Recorded } from './clean-server-record.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { pacific, readJson, stateDir, writeJson } from './disk-state.ts';
import { NODE, outOfDate } from './install-disk-alert.ts';
import { homeScratchDir, scratchDir, SHARED_DISK } from './scratch-dir.mjs';

const gh = (args: string[], env: Record<string, string | undefined>) =>
  execFileSync('gh', args, { env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });

const state = stateDir();
const pruneFile = join(state, 'store-prune.json');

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
  sessionPrefixes: [...new Set([...sessionPrefixes(homedir(), scratchDir), ...sessionPrefixes(homedir(), homeScratchDir)])],
  scratch: scratchDir,
  oldScratch: homeScratchDir,
  disks: [SHARED_DISK],
  extras: {
    sharedTmp: [join(SHARED_DISK, 'tmp')],
    logs: join(homedir(), '.t3', 'userdata', 'logs', 'provider'),
    session: process.env.CLAUDE_CODE_SESSION_ID,
    store: {
      // Each disk has its own store.
      folders: [process.cwd(), scratchDir],
      lastPruned: () => readJson<{ at: number }>(pruneFile)?.at,
      pruned: at => writeJson(pruneFile, { at, when: pacific(at) }),
      prune: folder => { execFileSync('pnpm', ['store', 'prune'], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 }); },
    },
  },
};

const section = (title: string, lines: string[]) => {
  if (lines.length) console.log(`\n${title}:\n${lines.map(line => `  ${line}`).join('\n')}`);
};

const diskFree = () => {
  const fs = statfsSync('/');
  return fs.bavail * fs.bsize;
};

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

function main(mode: Mode): number {
  const before = diskNow();
  const applying = mode === 'apply' || mode === 'after-merge';
  if (mode === 'check') {
    const planned = plan(config);
    console.log(before.warning ?? before.summary);
    const overdue = planned.needsHuman.filter(line => !planned.fresh.includes(line));
    section('Needs a human (older than 3 days)', overdue);
    section('Could not read', planned.unreadable);
    const alert = alertProblem(state, Date.now(), () => outOfDate({ home: homedir(), source: import.meta.dirname, node: NODE }));
    console.log(alert ?? `Disk alert: running. ${join(state, 'status.json')} holds what it last saw.`);
    return before.warning || alert || overdue.length ? 1 : planned.unreadable.length ? 2 : 0;
  }
  const clean = (): Recorded => {
    const planned = plan(config);
    console.log(applying ? 'Listed for removal:' : 'Would remove:');
    for (const target of planned.targets) console.log(`  ${target.bytes ? size(target.bytes) : '-'}  ${target.path} (${target.age}, ${target.worktree ? 'worktree: ' : ''}${target.why})`);
    console.log(`Total: ${planned.targets.length} item(s), about ${size(planned.targets.reduce((sum, target) => sum + target.bytes, 0))}`);
    const result = applying ? apply(config, planned) : { ...planned, removed: [] };
    section('Kept', result.refused);
    section('Needs a human', result.needsHuman);
    section('Could not read', result.unreadable);
    return { ...result, exit: result.unreadable.length ? 2 : result.needsHuman.length ? 1 : 0 };
  };
  if (!applying) {
    const { exit } = clean();
    console.log(`\n${before.summary}. Nothing was removed; run with --apply to remove.`);
    return exit;
  }
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { exit, freed } = record({ folder: state, mode, head, now: Date.now, free: () => diskFree() }, clean);
  console.log(`\nBefore: ${before.summary}\nAfter:  ${diskNow().summary}`);
  console.log(`Freed on /: ${size(Math.max(0, freed))}`);
  // What waits for a person is not a failure of the merge this runs after.
  return mode === 'after-merge' && exit === 1 ? 0 : exit;
}

try {
  process.exitCode = main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(`CLEAN FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
