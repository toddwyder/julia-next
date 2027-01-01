// The parts of `pnpm triage` that need no network and no disk: which failures count, which have
// already been handed to a builder, and what the weekly note says.
import { AXIOM_DATASET, clean, isError, type Issue, type Row } from './observe-plan.ts';
import { REAL_ONLY } from './test-events.ts';
import { HANDLED, type Handled } from './triage-handled.ts';

const DAY = 86400;
/** A hand-out with no pull request this long is given to a builder again. Under a day, so a daily run sees it. */
export const RETRY_AFTER = 20 * 3600 * 1000;
/** Builders one error gets before it is a person's. */
export const TRIES = 3;
/** How long a merged fix takes to be live; events until then are not a return. */
const DEPLOY = 30 * 60 * 1000;
/** Three builders at once is the most there may be. */
export const BUILDERS = 3;

export type Command = { noState: boolean; weekly: boolean; limit: number };

export const USAGE = 'usage: pnpm triage [--no-state] [--limit 3]  |  pnpm triage --weekly';

export function parseArgs(args: string[]): Command {
  const command: Command = { noState: false, weekly: false, limit: BUILDERS };
  const rest = args.filter(arg => arg !== '--');
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--no-state') command.noState = true;
    else if (arg === '--weekly') command.weekly = true;
    else if (arg === '--limit' && /^[0-3]$/.test(rest[index + 1] ?? '')) command.limit = Number(rest[index += 1]);
    else throw new Error(USAGE);
  }
  return command;
}

/**
 * One error handed to a builder. Entries written before `tries` was recorded have only the first
 * three fields and perhaps `closedAt`.
 */
export type HandOut = {
  key: string;
  title: string;
  at: string;
  kind?: 'new' | 'retry' | 'regressed';
  tries?: number;
  /** When the first of these tries was handed out: an older pull request is not for them. */
  first?: string;
  /** The open or merged pull request that names this error. */
  pr?: number;
  /** When that pull request was merged. */
  fixedAt?: string;
  /** When the last try ran out. */
  humanAt?: string;
  /** Set when the failure has stopped, or was closed in Sentry, without a pull request. */
  closedAt?: string;
};
/** `waiting` holds the Axiom failures that found no free builder, so they outlast the window. */
export type State = { lastRun?: string; handed: HandOut[]; waiting?: Work[] };

export function parseState(text: string): State {
  const state = JSON.parse(text) as State;
  if (!Array.isArray(state?.handed)) throw new Error('The triage state file has no list of hand-outs');
  return state;
}

/** Back to the last run, so that a late run misses nothing; a day at least, two weeks at most. */
export function windowSeconds(state: State, now: number): number {
  const since = state.lastRun ? Math.ceil((now - Date.parse(state.lastRun)) / 1000) : 0;
  return Math.min(Math.max(since, DAY), 14 * DAY);
}

/**
 * `seen` is the last time Sentry had the error when it was read. `mark` is the line a fix's pull
 * request carries. `note` says why an error is here again. `from` is set on an Axiom failure that
 * was counted only from after its fix.
 */
export type Work = { key: string; source: 'sentry' | 'axiom' | 'check'; title: string; detail: string; look: string; mark: string; note?: string; seen?: string; from?: string };
const markFor = (key: string) => `Triage: ${key}`;

const latest = (state: State, key: string) => state.handed.filter(out => out.key === key).at(-1);
export const sentryKey = (id: string) => `sentry:${id}`;

/** Unresolved issues of level error that are not on the handled list. */
export function sentryErrors(issues: Issue[], handled: Handled[] = HANDLED): Issue[] {
  return issues.filter(issue => isError(issue) && !handled.some(entry => 'title' in entry && entry.title.test(issue.title)));
}

/** When Sentry last marked an issue as come back, from the issue's activity. */
export function regressedAt(activity: { type: string; dateCreated: string }[] = []): string | undefined {
  return activity.filter(item => item.type === 'set_regression').map(item => item.dateCreated).sort().at(-1);
}

/**
 * When an error stopped being a builder's job: its fix was merged, or it was closed. A hand-out
 * from before these were recorded counts as handled once a retry would have been due.
 */
function handledAt(out: HandOut): number | undefined {
  const at = out.fixedAt ?? out.closedAt;
  if (at) return Date.parse(at);
  return out.tries === undefined ? Date.parse(out.at) + RETRY_AFTER : undefined;
}

/** The fix's pull request is still open, so the error is taken care of. */
const awaitingMerge = (out: HandOut) => out.pr !== undefined && !out.fixedAt;

/**
 * Never handed out, or back since it last was: events after it was handled, or Sentry itself
 * saying it has come back. Neither counts while the fix is unmerged or still deploying.
 */
export function newOrReturned(state: State, issue: Issue, regression: string | undefined): boolean {
  const out = latest(state, sentryKey(issue.id));
  if (!out) return true;
  if (awaitingMerge(out)) return false;
  const handled = handledAt(out);
  if (handled !== undefined && Date.parse(issue.lastSeen) > handled + DEPLOY) return true;
  const after = out.fixedAt ? Math.max(Date.parse(out.at), Date.parse(out.fixedAt) + DEPLOY) : Date.parse(out.at);
  return regression !== undefined && Date.parse(regression) > after;
}

export function sentryWork(issue: Issue, secrets: string[] = [], regression?: string): Work {
  return {
    key: sentryKey(issue.id),
    source: 'sentry',
    title: clean(issue.title, 200, secrets),
    seen: [issue.lastSeen, regression ?? ''].sort().at(-1),
    detail: `x${issue.count}, first ${issue.firstSeen}, last ${issue.lastSeen}`,
    look: `pnpm observe --issue ${issue.id}`,
    mark: markFor(sentryKey(issue.id)),
  };
}

const SUCCESS = new Set(['ok', 'recipe']);
/** Failures of one event and action that are too many to be a one-off. */
export const abnormal = (failed: number, total: number) => failed >= 3 || (failed >= 2 && failed * 2 >= total);

/** countsApl with the error code, which tells one failed save from another. */
export const FAILURES_APL = `['${AXIOM_DATASET}'] ${REAL_ONLY} | summarize n=count(), at=max(_time) by event, outcome=column_ifexists("outcome", ""), action=column_ifexists("action", ""), code=column_ifexists("code", ""), job=column_ifexists("job", "")`;

const expected = (row: Row, handled: Handled[]) => handled.find(entry => 'event' in entry && entry.event === row.event
  && entry.outcome === row.outcome && (entry.action === undefined || entry.action === (row.action ?? ''))
  && (entry.code === undefined || entry.code === (row.code ?? '')));

/** The jobs on this server, whose one failure needs a builder. The keep sync's rows share their action with browsers', so it marks its own. */
const JOBS = new Set(['julia-next.backup backup', 'julia-next.backup-copy copy', 'julia-next.recipes clean-server', 'julia-next.recipes free-slot']);
const fromJob = (name: string, row: Row) => JOBS.has(name) || row.job === 'server';

/** How often each handled failure happened, from FAILURES_APL's rows, most first. */
export function handledCounts(counts: Row[], handled: Handled[] = HANDLED): { reason: string; count: number }[] {
  const totals = new Map<string, number>();
  for (const row of counts) {
    const entry = expected(row, handled);
    if (entry) totals.set(entry.reason, (totals.get(entry.reason) ?? 0) + Number(row.n));
  }
  return [...totals].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

export type SentrySent = { title: string; dateCreated: string; tags?: { key: string; value: string }[] };

/** The two failures the server sends to Sentry and to Axiom separately, so either can go missing. */
export function alsoForSentry(row: Row): boolean {
  return row.outcome === 'failed' && (row.event === 'julia-next.recipes' || row.event === 'julia-next.recipe-import');
}

/** Whether Sentry has an event, since `from`, for this failure. */
function inSentry(row: Row, sent: SentrySent[], from: string): boolean {
  if (!alsoForSentry(row)) return false;
  return sent.some(event => Date.parse(event.dateCreated) >= Date.parse(from) && (row.event === 'julia-next.recipes'
    ? event.title.includes(`recipe ${row.action} failed (${row.code || 'unknown'})`)
    : Boolean(event.tags?.some(tag => tag.key === 'route' && tag.value === '/api/recipe-import'))));
}

/** The abnormal failure groups among FAILURES_APL's rows. `sent` is what Sentry has since `from`. */
export function axiomWork(counts: Row[], sent: SentrySent[] = [], from = '', handled: Handled[] = HANDLED): Work[] {
  const groups = new Map<string, { total: number; failed: number; outcomes: Map<string, number>; jobFailed?: string; jobOk?: string }>();
  for (const row of counts) {
    const [event, action, outcome] = [row.event, row.action, row.outcome].map(value => String(value ?? ''));
    if (!outcome) continue;
    const name = action ? `${event} ${action}` : event;
    const group = groups.get(name) ?? { total: 0, failed: 0, outcomes: new Map<string, number>() };
    groups.set(name, group);
    group.total += Number(row.n);
    const job = fromJob(name, row);
    const later = (a = '') => (a > String(row.at ?? '') ? a : String(row.at ?? ''));
    if (job && SUCCESS.has(outcome)) group.jobOk = later(group.jobOk);
    // A job sends nothing to Sentry, so a browser's issue there does not stand for it.
    if (SUCCESS.has(outcome) || expected(row, handled) || (!job && inSentry(row, sent, from))) continue;
    if (job) group.jobFailed = later(group.jobFailed);
    group.failed += Number(row.n);
    group.outcomes.set(outcome, (group.outcomes.get(outcome) ?? 0) + Number(row.n));
  }
  // A job's failure counts from the first, until the job has succeeded again.
  return [...groups].filter(([, group]) => abnormal(group.failed, group.total)
    || (group.jobFailed !== undefined && !(group.jobOk! > group.jobFailed))).map(([name, group]) => ({
    key: `axiom:${name}`,
    source: 'axiom' as const,
    title: `${clean(name)} keeps failing`,
    detail: `${group.failed} of ${group.total} failed (${[...group.outcomes].map(([outcome, n]) => `${clean(outcome, 40)} x${n}`).join(', ')})`,
    look: 'pnpm observe --axiom',
    mark: markFor(`axiom:${name}`),
  }));
}

export type Pull = { number: number; state: string; createdAt: string; mergedAt: string | null; body: string; isCrossRepository: boolean };

/** The errors a pull request's description says it fixes, one `Triage: <key>` line each. */
const marked = (body: string) => [...body.matchAll(/^[ \t]*Triage:[ \t]*`?(.+?)`?[ \t\r]*$/gm)].map(match => match[1]);

/**
 * The state with each error's latest hand-out matched to its pull request. An open or merged one
 * counts; a closed one, or one from a fork, does not.
 */
export function settle(state: State, pulls: Pull[]): State {
  const ours = pulls.filter(pull => !pull.isCrossRepository && (pull.state === 'OPEN' || pull.state === 'MERGED'))
    .map(pull => ({ ...pull, keys: marked(pull.body) }));
  const handed = state.handed.map(out => {
    if (out.fixedAt || out !== latest(state, out.key)) return out;
    const matching = ours.filter(pull => pull.keys.includes(out.key) && Date.parse(pull.createdAt) >= Date.parse(out.first ?? out.at));
    const found = matching.find(pull => pull.state === 'MERGED') ?? matching[0];
    const { pr: _pr, ...rest } = out;
    if (!found) return rest;
    const { humanAt: _humanAt, ...kept } = rest;
    return { ...kept, pr: found.number, ...(found.mergedAt ? { fixedAt: found.mergedAt } : {}) };
  });
  return { ...state, handed };
}

/**
 * `items` were counted from `from`. A group whose fix went live after that is counted again from
 * then, so that failures from before the fix do not count and those after it are not missed.
 */
export async function sinceFixes(state: State, items: Work[], from: string, now: string, read: (from: string) => Promise<Work[]>): Promise<Work[]> {
  let result = items;
  for (const out of state.handed) {
    if (!out.key.startsWith('axiom:') || !out.fixedAt || out !== latest(state, out.key)) continue;
    const live = Date.parse(out.fixedAt) + DEPLOY;
    if (live <= Date.parse(from)) continue;
    const since = new Date(live).toISOString();
    const found = live < Date.parse(now) ? (await read(since)).find(item => item.key === out.key) : undefined;
    result = [...result.filter(item => item.key !== out.key), ...(found ? [{ ...found, from: since }] : [])];
  }
  return result;
}

/** `started` and `read` are when this run began reading and had finished; `from` is how far back Axiom was read. */
export type Run = { started: string; read: string; from: string };

/**
 * What to hand out now, and the state once it has been. `sentry` holds the issues that are new or
 * returned; `axiom` every group that is abnormal now, and every check that fails now; `open` every unresolved Sentry error, for
 * the retries. What is over `limit` waits for a later run.
 */
export function plan(state: State, sentry: Work[], axiom: Work[], run: Run, limit: number, open: Work[] = []): { work: Work[]; waiting: Work[]; human: Work[]; state: State } {
  // What waited goes first, with today's figures if it is still failing.
  const held = (state.waiting ?? []).map(item => axiom.find(now => now.key === item.key) ?? item);
  const failing = [...held, ...axiom.filter(item => !held.some(other => other.key === item.key))];
  const keys = new Set(failing.map(item => item.key));
  // A group that stopped failing is closed, so that its return is handed out again. Not while its
  // fix waits to be merged: a quiet day is not the end of it.
  let handed = state.handed.map(out => !out.key.startsWith('sentry:') && !out.closedAt && !awaitingMerge(out) && !keys.has(out.key) ? { ...out, closedAt: run.read } : out);

  const record = new Map<string, Pick<HandOut, 'kind' | 'tries' | 'first'>>();
  const fresh: Work[] = [];
  const add = (item: Work, kind: 'new' | 'regressed') => {
    record.set(item.key, { kind, tries: 1 });
    const pr = latest(state, item.key)?.pr;
    fresh.push(kind === 'new' ? item : { ...item, note: `came back after it was fixed${pr ? ` (#${pr})` : ''}` });
  };
  for (const item of sentry) add(item, latest(state, item.key) ? 'regressed' : 'new');
  for (const item of failing) {
    const out = latest(state, item.key);
    if (!out) add(item, 'new');
    // Fixed: only failures counted from after the fix went live bring it back.
    else if (out.fixedAt) { if (Date.parse(item.from ?? run.from) >= Date.parse(out.fixedAt) + DEPLOY) add(item, 'regressed'); }
    else if (out.closedAt && !awaitingMerge(out)) add(item, 'regressed');
  }

  const retries: Work[] = [];
  const human: Work[] = [];
  for (const out of handed.filter(out => out === latest({ handed }, out.key))) {
    const overdue = out.tries !== undefined && !out.pr && !out.fixedAt && !out.closedAt && !record.has(out.key)
      && Date.parse(run.read) - Date.parse(out.at) >= RETRY_AFTER;
    if (!overdue) continue;
    const current = [...open, ...failing].find(item => item.key === out.key);
    // A Sentry issue no longer unresolved was closed or ignored by a person.
    if (!current) handed = handed.map(other => other === out ? { ...out, closedAt: run.read } : other);
    else if (out.tries! >= TRIES) {
      human.push({ ...current, note: 'needs a human' });
      handed = handed.map(other => other === out ? { ...out, humanAt: out.humanAt ?? run.read } : other);
    } else {
      record.set(out.key, { kind: 'retry', tries: out.tries! + 1, first: out.first ?? out.at });
      retries.push({ ...current, note: `needs a builder (retry ${out.tries})` });
    }
  }

  const due = [...fresh, ...retries];
  const work = due.slice(0, limit);
  const waiting = due.slice(limit);
  return {
    work,
    waiting,
    human,
    state: {
      // The next run looks back to when this one began, so nothing logged meanwhile is missed.
      lastRun: run.started,
      handed: [...handed, ...work.map(({ key, title, seen }) => {
        // No earlier than the error itself, or what arrived during the read would look like a return.
        const at = seen && seen > run.read ? seen : run.read;
        return { key, title, at, first: at, ...record.get(key) };
      })],
      // A retry stays due by itself.
      waiting: waiting.filter(item => item.source !== 'sentry' && record.get(item.key)?.kind !== 'retry'),
    },
  };
}

export function formatPlan(work: Work[], waiting: Work[], human: Work[] = []): string {
  if (!work.length && !waiting.length && !human.length) return 'Nothing needs a builder.';
  const entry = (item: Work) => `- ${item.title}${item.note ? `\n  ${item.note}` : ''}\n  ${item.detail}\n  look: ${item.look}`;
  return [
    ...(work.length || waiting.length ? [
      `${work.length} for a builder now${waiting.length ? `, ${waiting.length} waiting` : ''}:`,
      ...work.map(item => `${entry(item)}\n  put this line in the pull request description: ${item.mark}`),
      ...waiting.map(item => `- waiting: ${item.title}`),
    ] : []),
    ...(human.length ? [`${human.length} that builders could not fix, for a human:`, ...human.map(entry)] : []),
  ].join('\n');
}

export type Merged = { number: number; mergedAt: string };

export function weeklyNote(state: State, merged: Merged[], handled: { reason: string; count: number }[] | undefined, now: number): string {
  const inWeek = (date: string | undefined) => date !== undefined && Date.parse(date) >= now - 7 * DAY * 1000;
  const list = (lines: string[]) => lines.length ? lines.map(line => `- ${line}`) : ['- Nothing.'];
  const short = (title: string) => title.length > 90 ? `${title.slice(0, 89)}…` : title;
  const dated = (kind: HandOut['kind']) => state.handed
    // Entries from before kinds were recorded were all new errors or returns, listed as new.
    .filter(out => (out.kind ?? 'new') === kind && inWeek(out.at))
    .map(out => `${short(out.title)} (${out.at.slice(0, 10)})`);
  const fixed = state.handed.filter(out => inWeek(out.fixedAt) || inWeek(out.closedAt))
    .map(out => `${short(out.title)}${out.pr ? ` (#${out.pr})` : ''}`);
  const stuck = state.handed
    .filter(out => out === latest(state, out.key) && !out.pr && !out.fixedAt && !out.closedAt && (out.humanAt || (out.tries ?? 0) > 1))
    .map(out => `${short(out.title)}: ${out.humanAt ? 'needs a human' : `try ${out.tries} of ${TRIES}`}`);
  return [
    `Julia, week to ${new Date(now).toISOString().slice(0, 10)}`,
    '',
    'New errors:',
    ...list(dated('new')),
    '',
    'Fixed or stopped:',
    ...list([...new Set(fixed)]),
    '',
    'Came back after a fix:',
    ...list(dated('regressed')),
    '',
    'Stuck:',
    ...list(stuck),
    '',
    'Failures that are expected and need nothing:',
    ...list(handled ? handled.map(({ reason, count }) => `${count} x ${reason}`) : ['Could not be counted.']),
    '',
    `Changes merged this week: ${merged.filter(pull => inWeek(pull.mergedAt)).length}.`,
  ].join('\n');
}
