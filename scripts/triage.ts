// `pnpm triage` lists only the production errors that need a builder: Sentry errors that are new
// or have come back, and Axiom failures that keep happening. scripts/triage-handled.ts holds what
// does not count. It also lists Julia's real address missing from the sign-in settings
// (scripts/sign-in-address.ts), which no event would tell of.
//
//   pnpm -s triage              hands out at most 3; the list goes to stderr, JSON to stdout
//   pnpm triage --limit 1       fewer, when builders are already at work
//   pnpm triage --no-state      a dry run: what was handed out before is neither read nor written
//   pnpm triage --weekly        the weekly note; writes nothing
//
// It remembers what it handed out in ~/.local/state/julia-triage/state.json. A fix's pull request
// says which error it is for with a `Triage: <key>` line in its description; `gh` is how that is
// read. An error is handed out again when events arrive after its fix was merged, or when it got
// no pull request in time; after three tries it is listed for a human.
//
// It ends 0 when nothing needs anyone, 1 when something does and 2 when it could not read
// everything, and then it remembers nothing.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { redact, seenSince, type Row } from './observe-plan.ts';
import { axiomReader, issues, request, secrets, sentryToken } from './observe-read.ts';
import { addressWork } from './sign-in-address.ts';
import {
  alsoForSentry, axiomWork, FAILURES_APL, formatPlan, handledCounts, newOrReturned, parseArgs, plan, regressedAt,
  sentryErrors, sentryWork, settle, sinceFixes, weeklyNote, windowSeconds, type Command, type Merged, type Pull, type SentrySent,
  type State, type Work,
} from './triage-plan.ts';
import { handOut, readState } from './triage-state.ts';

const STATE_FILE = join(homedir(), '.local', 'state', 'julia-triage', 'state.json');
const DAY = 86400;

/** `fresh` is new or returned; `open` is every unresolved error, for the retries. */
async function sentry(state: State, now: number): Promise<{ fresh: Work[]; open: Work[] }> {
  const token = await sentryToken();
  const unresolved = sentryErrors(await issues(token, 'is:unresolved'));
  const fresh: Work[] = [];
  for (const issue of seenSince(unresolved, now - 14 * DAY * 1000)) {
    // Only an issue handed out before needs its history, to tell whether it has come back since.
    let regression: string | undefined;
    if (!newOrReturned(state, issue, undefined)) {
      const detail = await (await request(`https://sentry.io/api/0/issues/${issue.id}/`, token)).json() as { activity?: Parameters<typeof regressedAt>[0] };
      regression = regressedAt(detail.activity);
    }
    if (newOrReturned(state, issue, regression)) fresh.push(sentryWork(issue, secrets, regression));
  }
  return { fresh, open: unresolved.map(issue => sentryWork(issue, secrets)) };
}

async function pulls<T>(args: string[]): Promise<T[]> {
  const { stdout } = await promisify(execFile)('gh', ['pr', 'list', '--limit', '200', ...args], { timeout: 60_000, maxBuffer: 20 * 1024 * 1024 });
  return JSON.parse(stdout) as T[];
}

/** The pull requests that may name an error. */
const markedPulls = () => pulls<Pull>(['--state', 'all', '--search', 'Triage in:body sort:created-desc',
  '--json', 'number,state,createdAt,mergedAt,body,isCrossRepository']);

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
  const now = Date.now();
  const since = new Date(now - 7 * DAY * 1000).toISOString().slice(0, 10);
  const stored = command.noState ? { handed: [] } : await readState(STATE_FILE);
  const merged = await pulls<Merged>(['--state', 'merged', '--search', `merged:>=${since}`, '--json', 'number,mergedAt']);
  const state = settle(stored, await markedPulls());
  let handled: ReturnType<typeof handledCounts> | undefined;
  try { handled = handledCounts(await (await axiomReader(7 * DAY))(FAILURES_APL)); } catch (error) {
    console.error(`Could not read: ${redact(error instanceof Error ? error.message : String(error), secrets)}`);
  }
  console.log(redact(weeklyNote(state, merged, handled, now), secrets));
  return handled ? 0 : 2;
}

async function triage(command: Command, stored: State) {
  const now = Date.now();
  const unread: string[] = [];
  const read = <T>(source: Promise<T>, otherwise: T) => source.catch((error: unknown) => {
    unread.push(redact(error instanceof Error ? error.message : String(error), secrets));
    return otherwise;
  });
  const found = await read<Pull[] | undefined>(markedPulls(), undefined);
  // Without the pull requests, what has a fix already is not known, so nothing is handed out.
  if (!found) return { work: [], waiting: [], human: [], unread, state: undefined };
  const state = settle(stored, found);
  // One at a time, because each asks 1Password.
  const fromSentry = await read(sentry(state, now), { fresh: [], open: [] });
  const window = windowSeconds(state, now);
  const from = new Date(now - window * 1000).toISOString();
  const counted = async () => sinceFixes(state, await axiom(window, now), from, new Date(now).toISOString(),
    since => axiom(Math.ceil((now - Date.parse(since)) / 1000), now));
  const fromAxiom = await read(counted(), []);
  // No event would tell of this: whoever cannot sign in cannot report it.
  const fromChecks = await read(addressWork(new Date(now).toISOString()), []);
  const run = { started: new Date(now).toISOString(), read: new Date().toISOString(), from };
  const planned = plan(state, fromSentry.fresh, [...fromChecks, ...fromAxiom], run, command.limit, fromSentry.open);
  // After a source that could not be read, nothing is remembered.
  return { ...planned, unread, state: unread.length ? undefined : planned.state };
}

async function main(command: Command): Promise<number> {
  if (command.weekly) return weekly(command);
  const { work, waiting, human, unread } = command.noState
    ? await triage(command, { handed: [] })
    : await handOut(STATE_FILE, state => triage(command, state));

  console.error(redact(formatPlan(work, waiting, human), secrets));
  for (const reason of unread) console.error(`Could not read: ${reason}`);
  console.log(redact(JSON.stringify({ work, waiting, human, unread }, null, 2), secrets));
  if (unread.length) return 2;
  return work.length || waiting.length || human.length ? 1 : 0;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exitCode = 2;
}
