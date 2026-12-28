// The server's own folders, and what each mode of `pnpm clean-server` does with them.
import { execFileSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { disk, ghCommand, ghEnvironment, parsePulls, sessionPrefixes, size, type Mode } from './clean-server-plan.ts';
import { alertProblem } from './clean-server-record.ts';
import { applyAndRecord, clean, section } from './clean-server-clean.ts';
import { plan, type Config } from './clean-server-run.ts';
import { pacific, readJson, stateDir, writeJson } from './disk-state.ts';
import { crontab, NODE, outOfDate } from './install-disk-alert.ts';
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
    t3State: join(homedir(), '.t3', 'userdata', 'statev2.sqlite'),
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

const diskFree = () => {
  const fs = statfsSync('/');
  return fs.bavail * fs.bsize;
};

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

export function main(mode: Mode): number {
  const before = diskNow();
  if (mode === 'check') {
    const planned = plan(config);
    console.log(before.warning ?? before.summary);
    const overdue = planned.needsHuman.filter(line => !planned.fresh.includes(line));
    section('Needs a human (older than 3 days)', overdue);
    section('Could not read', planned.unreadable);
    const alert = alertProblem(state, Date.now(), () => outOfDate({ home: homedir(), source: import.meta.dirname, node: NODE, crontab }));
    console.log(alert ?? `Disk alert: running. ${join(state, 'status.json')} holds what it last saw.`);
    return before.warning || alert || overdue.length ? 1 : planned.unreadable.length ? 2 : 0;
  }
  if (mode === 'dry-run') {
    const { exit } = clean(config, { apply: false });
    console.log(`\n${before.summary}. Nothing was removed; run with --apply to remove.`);
    return exit;
  }
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { exit, freed } = applyAndRecord(config, mode, { folder: state, head, now: Date.now, free: diskFree });
  console.log(`\nBefore: ${before.summary}\nAfter:  ${diskNow().summary}`);
  console.log(`Freed on /: ${size(Math.max(0, freed))}`);
  return exit;
}
