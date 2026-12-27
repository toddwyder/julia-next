// `pnpm triage` lists only the production errors that need a builder: Sentry errors that are new
// or have come back, and Axiom failures that keep happening. scripts/triage-handled.ts holds what
// does not count.
//
//   pnpm -s triage              hands out at most 3; the list goes to stderr, JSON to stdout
//   pnpm triage --limit 1       fewer, when builders are already at work
//   pnpm triage --no-state      a dry run: what was handed out before is neither read nor written
//   pnpm triage --weekly        the weekly note
//
// It remembers what it handed out in ~/.local/state/julia-triage/state.json. It ends 0 when
// nothing needs a builder, 1 when something does and 2 when it could not read everything, and
// then it remembers nothing.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { COUNTS_APL, redact, seenSince, type Issue } from './observe-plan.ts';
import { axiomReader, issues, request, secrets, sentryToken } from './observe-read.ts';
import {
  axiomWork, formatPlan, newOrReturned, parseArgs, parseState, plan, regressedAt, sentryErrors,
  sentryWork, weeklyNote, windowSeconds, type Command, type Merged, type State, type Work,
} from './triage-plan.ts';

const STATE_FILE = join(homedir(), '.local', 'state', 'julia-triage', 'state.json');
const DAY = 86400;

async function readState(): Promise<State> {
  try { return parseState(await readFile(STATE_FILE, 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { handed: [] };
    throw error;
  }
}

async function writeState(state: State) {
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(`${STATE_FILE}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  await rename(`${STATE_FILE}.tmp`, STATE_FILE);
}

async function sentry(state: State, now: number): Promise<Work[]> {
  const token = await sentryToken();
  const seen = seenSince(await issues(token, 'is:unresolved'), now - 14 * DAY * 1000);
  const fresh: Issue[] = [];
  for (const issue of sentryErrors(seen)) {
    // Only an issue handed out before needs its history, to tell whether it has come back since.
    let regression: string | undefined;
    if (!newOrReturned(state, issue, undefined)) {
      const detail = await (await request(`https://sentry.io/api/0/issues/${issue.id}/`, token)).json() as { activity?: Parameters<typeof regressedAt>[0] };
      regression = regressedAt(detail.activity);
    }
    if (newOrReturned(state, issue, regression)) fresh.push(issue);
  }
  return fresh.map(sentryWork);
}

async function axiom(since: number): Promise<Work[]> {
  return axiomWork(await (await axiomReader(since))(COUNTS_APL));
}

async function weekly(command: Command): Promise<number> {
  const since = new Date(Date.now() - 7 * DAY * 1000).toISOString().slice(0, 10);
  const { stdout } = await promisify(execFile)('gh', ['pr', 'list', '--state', 'merged', '--search', `merged:>=${since}`, '--limit', '200', '--json', 'number,title,mergedAt'], { timeout: 60_000 });
  const state = command.noState ? { handed: [] } : await readState();
  console.log(redact(weeklyNote(state, JSON.parse(stdout) as Merged[], Date.now())));
  return 0;
}

async function main(command: Command): Promise<number> {
  if (command.weekly) return weekly(command);
  const now = Date.now();
  const state = command.noState ? { handed: [] } : await readState();
  const unread: string[] = [];
  const read = (source: Promise<Work[]>) => source.catch((error: unknown) => {
    unread.push(redact(error instanceof Error ? error.message : String(error), secrets));
    return [] as Work[];
  });
  // One at a time, because each asks 1Password.
  const fromSentry = await read(sentry(state, now));
  const fromAxiom = await read(axiom(windowSeconds(state, now)));
  const planned = plan(state, fromSentry, fromAxiom, new Date(now).toISOString(), command.limit);

  console.error(redact(formatPlan(planned.work, planned.waiting), secrets));
  for (const reason of unread) console.error(`Could not read: ${reason}`);
  console.log(redact(JSON.stringify({ work: planned.work, waiting: planned.waiting, unread }, null, 2), secrets));
  if (unread.length) return 2;
  if (!command.noState) await writeState(planned.state);
  return planned.work.length || planned.waiting.length ? 1 : 0;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exitCode = 2;
}
