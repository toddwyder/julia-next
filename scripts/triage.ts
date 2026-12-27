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
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { redact, seenSince, type Row } from './observe-plan.ts';
import { axiomReader, issues, request, secrets, sentryToken } from './observe-read.ts';
import {
  alsoForSentry, axiomWork, FAILURES_APL, formatPlan, newOrReturned, parseArgs, plan, regressedAt,
  sentryErrors, sentryWork, weeklyNote, windowSeconds, type Command, type Merged, type SentrySent, type State, type Work,
} from './triage-plan.ts';
import { handOut, readState } from './triage-state.ts';

const STATE_FILE = join(homedir(), '.local', 'state', 'julia-triage', 'state.json');
const DAY = 86400;

async function sentry(state: State, now: number): Promise<Work[]> {
  const token = await sentryToken();
  const seen = seenSince(await issues(token, 'is:unresolved'), now - 14 * DAY * 1000);
  const fresh: Work[] = [];
  for (const issue of sentryErrors(seen)) {
    // Only an issue handed out before needs its history, to tell whether it has come back since.
    let regression: string | undefined;
    if (!newOrReturned(state, issue, undefined)) {
      const detail = await (await request(`https://sentry.io/api/0/issues/${issue.id}/`, token)).json() as { activity?: Parameters<typeof regressedAt>[0] };
      regression = regressedAt(detail.activity);
    }
    if (newOrReturned(state, issue, regression)) fresh.push(sentryWork(issue, secrets, regression));
  }
  return fresh;
}

/** The latest events of every issue Sentry has seen since `from`, whatever its status. */
async function sentryEvents(from: number): Promise<SentrySent[]> {
  const token = await sentryToken();
  const events: SentrySent[] = [];
  for (const issue of seenSince(await issues(token, ''), from)) {
    events.push(...await (await request(`https://sentry.io/api/0/issues/${issue.id}/events/`, token)).json() as SentrySent[]);
  }
  return events;
}

async function axiom(since: number, now: number): Promise<Work[]> {
  const counts: Row[] = await (await axiomReader(since))(FAILURES_APL);
  const from = now - since * 1000;
  const sent = counts.some(alsoForSentry) ? await sentryEvents(from) : [];
  return axiomWork(counts, sent, new Date(from).toISOString());
}

async function weekly(command: Command): Promise<number> {
  const since = new Date(Date.now() - 7 * DAY * 1000).toISOString().slice(0, 10);
  const { stdout } = await promisify(execFile)('gh', ['pr', 'list', '--state', 'merged', '--search', `merged:>=${since}`, '--limit', '200', '--json', 'number,title,mergedAt'], { timeout: 60_000 });
  const state = command.noState ? { handed: [] } : await readState(STATE_FILE);
  console.log(redact(weeklyNote(state, JSON.parse(stdout) as Merged[], Date.now())));
  return 0;
}

async function triage(command: Command, state: State) {
  const now = Date.now();
  const unread: string[] = [];
  const read = (source: Promise<Work[]>) => source.catch((error: unknown) => {
    unread.push(redact(error instanceof Error ? error.message : String(error), secrets));
    return [] as Work[];
  });
  // One at a time, because each asks 1Password.
  const fromSentry = await read(sentry(state, now));
  const fromAxiom = await read(axiom(windowSeconds(state, now), now));
  const planned = plan(state, fromSentry, fromAxiom, { started: new Date(now).toISOString(), read: new Date().toISOString() }, command.limit);
  // After a source that could not be read, nothing is remembered.
  return { ...planned, unread, state: unread.length ? undefined : planned.state };
}

async function main(command: Command): Promise<number> {
  if (command.weekly) return weekly(command);
  const { work, waiting, unread } = command.noState
    ? await triage(command, { handed: [] })
    : await handOut(STATE_FILE, state => triage(command, state));

  console.error(redact(formatPlan(work, waiting), secrets));
  for (const reason of unread) console.error(`Could not read: ${reason}`);
  console.log(redact(JSON.stringify({ work, waiting, unread }, null, 2), secrets));
  if (unread.length) return 2;
  return work.length || waiting.length ? 1 : 0;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exitCode = 2;
}
