// The parts of `pnpm triage` that need no network and no disk: which failures count, which have
// already been handed to a builder, and what the weekly note says.
import { isError, oneLine, type Issue, type Row } from './observe-plan.ts';
import { HANDLED, type Handled } from './triage-handled.ts';

const DAY = 86400;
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

/** One error handed to a builder. `closedAt` is set when an Axiom failure has stopped. */
export type HandOut = { key: string; title: string; at: string; closedAt?: string };
export type State = { lastRun?: string; handed: HandOut[] };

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

export type Work = { key: string; source: 'sentry' | 'axiom'; title: string; detail: string; look: string };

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

/** Never handed out, or come back since it last was. */
export function newOrReturned(state: State, issue: Issue, regression: string | undefined): boolean {
  const out = latest(state, sentryKey(issue.id));
  return !out || (regression !== undefined && Date.parse(regression) > Date.parse(out.at));
}

export function sentryWork(issue: Issue): Work {
  return {
    key: sentryKey(issue.id),
    source: 'sentry',
    title: oneLine(issue.title),
    detail: `x${issue.count}, first ${issue.firstSeen}, last ${issue.lastSeen}`,
    look: `pnpm observe --issue ${issue.id}`,
  };
}

const SUCCESS = new Set(['ok', 'recipe']);
/** Failures of one event and action that are too many to be a one-off. */
export const abnormal = (failed: number, total: number) => failed >= 3 || (failed >= 2 && failed * 2 >= total);

/** The abnormal failure groups among COUNTS_APL's rows. */
export function axiomWork(counts: Row[], handled: Handled[] = HANDLED): Work[] {
  const groups = new Map<string, { total: number; failed: number; outcomes: string[] }>();
  for (const row of counts) {
    const [event, action, outcome] = [row.event, row.action, row.outcome].map(value => String(value ?? ''));
    if (!outcome) continue;
    const name = action ? `${event} ${action}` : event;
    const group = groups.get(name) ?? { total: 0, failed: 0, outcomes: [] };
    groups.set(name, group);
    group.total += Number(row.n);
    const excused = handled.some(entry => 'event' in entry && entry.event === event && entry.outcome === outcome
      && (entry.action === undefined || entry.action === action));
    if (SUCCESS.has(outcome) || excused) continue;
    group.failed += Number(row.n);
    group.outcomes.push(`${oneLine(outcome, 40)} x${row.n}`);
  }
  return [...groups].filter(([, group]) => abnormal(group.failed, group.total)).map(([name, group]) => ({
    key: `axiom:${name}`,
    source: 'axiom' as const,
    title: `${oneLine(name)} keeps failing`,
    detail: `${group.failed} of ${group.total} failed (${group.outcomes.join(', ')})`,
    look: 'pnpm observe --axiom',
  }));
}

/**
 * What to hand out now, and the state once it has been. `sentry` holds the issues that are new or
 * returned; `axiom` every group that is abnormal now. What is over `limit` waits for a later run.
 */
export function plan(state: State, sentry: Work[], axiom: Work[], now: string, limit: number): { work: Work[]; waiting: Work[]; state: State } {
  const failing = new Set(axiom.map(item => item.key));
  // A group that stopped failing is closed, so that its return is handed out again.
  const handed = state.handed.map(out => out.key.startsWith('axiom:') && !out.closedAt && !failing.has(out.key) ? { ...out, closedAt: now } : out);
  const fresh = [...sentry, ...axiom.filter(item => { const out = latest(state, item.key); return !out || out.closedAt; })];
  const work = fresh.slice(0, limit);
  return {
    work,
    waiting: fresh.slice(limit),
    // While some wait, the next run still looks back to before this one.
    state: { lastRun: fresh.length > limit ? state.lastRun : now, handed: [...handed, ...work.map(({ key, title }) => ({ key, title, at: now }))] },
  };
}

export function formatPlan(work: Work[], waiting: Work[]): string {
  if (!work.length && !waiting.length) return 'Nothing needs a builder.';
  return [
    `${work.length} for a builder now${waiting.length ? `, ${waiting.length} waiting` : ''}:`,
    ...work.map(item => `- ${item.title}\n  ${item.detail}\n  look: ${item.look}`),
    ...waiting.map(item => `- waiting: ${item.title}`),
  ].join('\n');
}

export type Merged = { number: number; title: string; mergedAt: string };

export function weeklyNote(state: State, merged: Merged[], now: number): string {
  const inWeek = (date: string) => Date.parse(date) >= now - 7 * DAY * 1000;
  const came = state.handed.filter(out => inWeek(out.at));
  const fixes = merged.filter(pull => inWeek(pull.mergedAt) && /^fix\b/i.test(pull.title));
  const list = (lines: string[]) => lines.length ? lines.map(line => `- ${line}`) : ['- Nothing.'];
  return [
    `Julia, week to ${new Date(now).toISOString().slice(0, 10)}`,
    '',
    'Errors that came up:',
    ...list(came.map(out => `${out.title} (${out.at.slice(0, 10)})`)),
    '',
    'Fixes merged:',
    ...list(fixes.map(pull => `${pull.title.replace(/^fix(\([^)]*\))?!?:\s*/i, '')} (#${pull.number})`)),
  ].join('\n');
}
