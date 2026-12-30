// `pnpm clean-server` looks after the shared server's disk.
//
//   pnpm clean-server                        list what would be removed, and what needs a person. Writes nothing.
//   pnpm clean-server --apply                remove the listed items
//   pnpm clean-server --apply --after-merge  the same, run after every merge: ends 0 unless the clean itself failed
//   pnpm clean-server --check                ends 1 if the disk is too full, something is overdue for a
//                                            person, or the disk alert has stopped
//
// It removes, after 2 days untouched, verify-julia run folders that no run.json names, and worktrees
// under the T3 worktree folder that hold nothing but what is made again and whose commits GitHub
// shows it has: every commit its HEAD reflog and ORIG_HEAD name, and either a branch whose merged or
// closed pull request ends at its HEAD, or a detached HEAD on GitHub's main, in a pull request or at
// a branch tip. A worktree whose pull request merged goes an hour after the merge and its last
// change, and its HEAD may then be behind the pull request's or on main.
// `clean-server-scratch.ts` says what else it removes and when. Everything else is only listed: as
// "Kept" if it is in a folder only agents write in, and "Needs a human" if a person could have made it.
// It ends 1 when something needs a person (with --check, only for lines older than 3 days, or a disk
// over 85% full or under 10 GB free) and 2 when it could not read what it needed.
//
// An `--apply` ends with the disk and the two folders that fill it, before and after. One that fails
// is reported to `pnpm observe` as a `clean-server` event (`clean-server-report.ts`).
//
// Every `--apply` leaves what it did in `~/.local/state/julia-disk`: `cleaner.json` for the last run
// and `events.log`, one line for each thing removed or kept and why. The disk alert, `disk-alert.ts`,
// reads it and tells Todd's phone when a run failed.
import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, encodePath, exitFor, ghCommand, ghEnvironment, parseArgs, parsePulls, parseWorktrees, sessionPrefixes, size, type Mode } from './clean-server-plan.ts';
import { reportCleanFailure } from './clean-server-report.ts';
import { apply, git, plan, type Config } from './clean-server-run.ts';
import { logEvent, readJson, stateDir, writeJson, type CleanerRun } from './disk-state.ts';
import { homeScratchDir, scratchDir, SHARED_DISK, standardScratchDirs } from './scratch-dir.mjs';

/** The alert's timer runs every 15 minutes, so three missed runs mean it has stopped. */
const ALERT_STALE_AFTER = 45 * 60_000;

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
  sessionPrefixes: [...new Set([scratchDir, homeScratchDir].flatMap(scratch => sessionPrefixes(homedir(), scratch)))],
  home: homedir(),
  scratch: scratchDir,
  oldScratch: homeScratchDir,
  leftoverRoots: standardScratchDirs,
  disks: [SHARED_DISK],
  extras: {
    sharedTmp: [join(SHARED_DISK, 'tmp')],
    logs: join(homedir(), '.t3', 'userdata', 'logs', 'provider'),
    t3State: join(homedir(), '.t3', 'userdata', 'statev2.sqlite'),
    session: process.env.CLAUDE_CODE_SESSION_ID,
    store: {
      // Each disk has its own store.
      folders: [process.cwd(), scratchDir],
      lastPruned: () => readJson<{ at: number }>(pruneFile)?.at,
      pruned: at => writeJson(pruneFile, { at }),
      prune: folder => { execFileSync('pnpm', ['store', 'prune'], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 }); },
    },
  },
};

const section = (title: string, lines: string[]) => {
  if (lines.length) console.log(`\n${title}:\n${lines.map(line => `  ${line}`).join('\n')}`);
};

/** What a folder takes up. `du` ends badly on what it may not read, and still counts the rest. */
function folderBytes(path: string): number | undefined {
  let output: string;
  try {
    output = execFileSync('du', ['-s', '--block-size=1', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 300_000 });
  } catch (error) {
    output = String((error as { stdout?: unknown }).stdout ?? '');
  }
  return output ? Number(output.split('\t')[0]) : undefined;
}

/** The disk and the folders that fill it, for the lines before and after a clean. */
function space() {
  // git lists the main checkout first.
  const main = parseWorktrees(git(config.repo, 'worktree', 'list', '--porcelain', '-z'))[0].path;
  const folders = [config.worktreeHome, join(config.sessions, encodePath(main)), config.sessions];
  const fs = statfsSync('/');
  return { used: (fs.blocks - fs.bfree) * fs.bsize, disk: diskNow().summary, folders: folders.map(path => ({ path, bytes: folderBytes(path) })) };
}

function printSpace(before: ReturnType<typeof space>) {
  const after = space();
  const shown = (bytes: number | undefined) => (bytes === undefined ? 'not there' : size(bytes));
  console.log(`\nBefore: ${before.disk}\nAfter:  ${after.disk}\nFreed on /: ${size(Math.max(0, before.used - after.used))}`);
  for (const [index, { path, bytes }] of after.folders.entries()) console.log(`${path}: ${shown(before.folders[index].bytes)} before, ${shown(bytes)} after`);
}

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

/** Why the disk alert cannot be relied on, or nothing. */
function alertProblem(): string | undefined {
  const status = readJson<{ checkedAtMs: number; checkedAt: string; sendProblem?: string }>(join(state, 'status.json'));
  const fix = 'Run `pnpm install-disk-alert`.';
  if (!status) return `WARNING: the disk alert has never run. ${fix}`;
  if (Date.now() - status.checkedAtMs > ALERT_STALE_AFTER) return `WARNING: the disk alert has not run since ${status.checkedAt}. ${fix}`;
  return status.sendProblem && `WARNING: the disk alert could not send its last message: ${status.sendProblem}`;
}

/** Lists, removes if asked, and says what happened. 2: something failed. 1: something waits for a person. */
function clean(applying: boolean) {
  const planned = plan(config);
  console.log(applying ? 'Listed for removal:' : 'Would remove:');
  for (const target of planned.targets) console.log(`  ${target.bytes ? size(target.bytes) : '-'}  ${target.path} (${target.age}, ${target.worktree ? 'worktree: ' : ''}${target.why})`);
  console.log(`Total: ${planned.targets.length} item(s), about ${size(planned.targets.reduce((sum, target) => sum + target.bytes, 0))}`);
  const result = applying ? apply(config, planned) : { ...planned, removed: [], failed: [] };
  section('Kept', result.refused);
  section('Needs a human', result.needsHuman);
  section('Could not read', result.unreadable);
  section('FAILED', result.failed);
  return { ...result, exit: result.unreadable.length || result.failed.length ? 2 : result.needsHuman.length ? 1 : 0 };
}

/** A clean that is written down: a run that throws is failed, one that is killed is left unfinished. */
async function recorded(mode: Mode): Promise<number> {
  const file = join(state, 'cleaner.json');
  const run: CleanerRun = { startedAt: Date.now(), mode };
  writeJson(file, run);
  try {
    const result = clean(true);
    for (const { path, why } of result.removed) logEvent(state, `removed ${path} (${why})`);
    for (const line of [...result.refused, ...result.needsHuman]) logEvent(state, `kept ${line}`);
    const error = result.failed[0] ?? result.unreadable[0];
    writeJson(file, { ...run, finishedAt: Date.now(), exit: result.exit, error });
    logEvent(state, `clean-finished exit=${result.exit} removed=${result.removed.length}${error ? ` error: ${error}` : ''}`);
    if (error) await reportCleanFailure(result.failed.length ? 'not-removed' : 'unreadable');
    return exitFor(mode, result.exit);
  } catch (error) {
    writeJson(file, { ...run, finishedAt: Date.now(), exit: 2, error: (error as Error).message });
    logEvent(state, `clean-failed: ${(error as Error).message}`);
    await reportCleanFailure('threw');
    throw error;
  }
}

async function main(mode: Mode): Promise<number> {
  const before = diskNow();
  if (mode === 'check') {
    const planned = plan(config);
    console.log(before.warning ?? before.summary);
    const overdue = planned.needsHuman.filter(line => !planned.fresh.includes(line));
    section('Needs a human (older than 3 days)', overdue);
    section('Could not read', planned.unreadable);
    const alert = alertProblem();
    console.log(alert ?? `Disk alert: running. ${join(state, 'status.json')} holds what it last saw.`);
    return before.warning || alert || overdue.length ? 1 : planned.unreadable.length ? 2 : 0;
  }
  if (mode === 'dry-run') {
    const { exit } = clean(false);
    console.log(`\n${before.summary}. Nothing was removed; run with --apply to remove.`);
    return exit;
  }
  const start = space();
  const exit = await recorded(mode);
  printSpace(start);
  return exit;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
