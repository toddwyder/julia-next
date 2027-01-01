// The parts of `pnpm observe` that need no network: what to ask Sentry and Axiom for, which
// answers count as errors, and what may be printed.

import { REAL_ONLY } from './test-events.ts';

export const SENTRY_ORG = 'tntworx';
// The `Julia Sentry` item's SENTRY_PROJECT names the old app's project; this app reports here.
export const SENTRY_PROJECT = 'julia-next';
// The dataset production writes to. The `Julia Axiom` item names `julia-preview`, which stopped
// receiving events in December 2026; Vercel does not give the production value back.
export const AXIOM_DATASET = 'julia-next-server';

export type Command = {
  /** Seconds back from now; undefined means each source's own default. */
  since?: number;
  issue?: string;
  axiomOnly: boolean;
  failOnErrors: boolean;
  /** Show test events too, which are left out otherwise. */
  tests?: boolean;
  /** Only what the test site (JUL-511) reported. */
  testSite?: boolean;
};

export const USAGE = 'usage: pnpm observe [--since 24h] [--issue <id>] [--axiom] [--tests]  |  pnpm observe --site test [--since 24h]  |  pnpm observe --since 1h --fail-on-errors';

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

export function parseSince(value: string): number {
  const match = /^([1-9]\d*)([smhd])$/.exec(value);
  if (!match) throw new Error(`Not a time window: ${value} (use 90s, 15m, 24h or 7d)`);
  return Number(match[1]) * UNITS[match[2]];
}

export function parseArgs(args: string[]): Command {
  const command: Command = { axiomOnly: false, failOnErrors: false };
  const rest = args.filter(arg => arg !== '--');
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--axiom') command.axiomOnly = true;
    else if (arg === '--fail-on-errors') command.failOnErrors = true;
    else if (arg === '--tests') command.tests = true;
    else if (arg === '--site' && rest[index + 1] === 'test') { command.testSite = true; index += 1; }
    else if (arg === '--since') command.since = parseSince(rest[index += 1] ?? '');
    else if (arg === '--issue' && /^\d+$/.test(rest[index + 1] ?? '')) command.issue = rest[index += 1];
    else throw new Error(USAGE);
  }
  if (command.failOnErrors && (command.since === undefined || command.issue || command.axiomOnly)) throw new Error(USAGE);
  if (command.testSite) {
    if (command.failOnErrors || command.issue || command.tests) throw new Error(USAGE);
    // The test site sends nothing to Sentry.
    command.axiomOnly = true;
  }
  return command;
}

/** An empty query asks for every status, so that a resolved or ignored error still counts. */
export function issuesUrl(query: '' | 'is:unresolved'): string {
  const url = new URL(`https://sentry.io/api/0/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/issues/`);
  url.searchParams.set('statsPeriod', '14d');
  url.searchParams.set('query', query);
  return url.href;
}

export const latestEventUrl = (issue: string) => `https://sentry.io/api/0/issues/${issue}/events/latest/`;

/** The next page of a Sentry list, from its `link` header. */
export function nextPage(link: string | null): string | null {
  const next = link?.split(/,\s*(?=<)/).find(part => part.includes('rel="next"') && part.includes('results="true"'));
  return next?.match(/^<([^>]+)>/)?.[1] ?? null;
}

export type Issue = {
  id: string;
  level: string;
  count: string;
  firstSeen: string;
  lastSeen: string;
  title: string;
  culprit: string;
};

export const isError = (issue: Issue) => issue.level === 'error' || issue.level === 'fatal';

/** Seen at or after `from` (milliseconds). */
export const seenSince = (issues: Issue[], from: number) => issues.filter(issue => Date.parse(issue.lastSeen) >= from);

export function classify(issues: Issue[]): { errors: Issue[]; info: Issue[]; other: Issue[] } {
  return {
    errors: issues.filter(isError),
    info: issues.filter(issue => issue.level === 'info'),
    other: issues.filter(issue => !isError(issue) && issue.level !== 'info'),
  };
}

/** Takes secrets and addresses out of text that came from an event. */
export function redact(text: string, secrets: string[] = []): string {
  const known = secrets.filter(Boolean).reduce((out, secret) => out.replaceAll(secret, '[secret]'), text);
  return known
    // The last part must be letters, so that a `package@1.2.3` in a stack stays readable.
    .replace(/[\w.+-]+(?:@|%40)(?:[\w-]+\.)+[a-z]{2,}(?![\w-])/gi, '[email]')
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [secret]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[secret]')
    .replace(/\b(?:sntry[su]_|xaat-|xapt-|sk-|ghp_|github_pat_|AIza)[\w=+/.-]{8,}/g, '[secret]')
    .replace(/\b(key|token|secret|password|auth|code)=[^&\s"']+/gi, '$1=[secret]')
    .replace(/(https?:\/\/[^\s?"']+)\?[^\s"']*/g, '$1?[query]');
}

export function oneLine(text: unknown, max = 200): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Redacted before it is cut, so that a cut cannot leave half a secret unrecognized. */
export const clean = (text: unknown, max?: number, secrets?: string[]) => oneLine(redact(String(text ?? ''), secrets), max);

/** Julia's own `browser` tag says `headless`, but Sentry writes over it from the user agent when it has one. */
const isHeadless = (browser?: string) => browser === 'headless' || !!browser?.startsWith('HeadlessChrome');

/** `browser` is the latest event's tag. */
export function formatIssue(issue: Issue, release?: string, browser?: string): string {
  const mark = isHeadless(browser) ? '  (latest event from a headless browser)' : '';
  return [
    `${issue.id} ${issue.level} x${issue.count}  first ${issue.firstSeen}  last ${issue.lastSeen}  release ${release ?? '-'}${mark}`,
    `  ${clean(issue.title)}`,
    ...(issue.culprit ? [`  at ${clean(issue.culprit)}`] : []),
  ].join('\n');
}

type Frame = { filename?: string | null; function?: string | null; lineNo?: number | null; inApp?: boolean };
export type SentryEvent = {
  dateCreated?: string;
  release?: { version?: string } | null;
  tags?: { key: string; value: string }[];
  entries?: { type: string; data: any }[];
};

const SHOWN_TAGS = ['route', 'release', 'environment', 'handled'];

/** The message, exceptions, in-app frames, four tags and the headless mark. Nothing else of the event is read. */
export function formatEvent(event: SentryEvent): string {
  const lines = [`latest event ${event.dateCreated ?? ''}`];
  // Any other `browser` tag is a person's browser and its version.
  const tags = (event.tags ?? []).filter(tag => SHOWN_TAGS.includes(tag.key) || (tag.key === 'browser' && isHeadless(tag.value)));
  lines.push(`tags: ${tags.map(tag => `${tag.key}=${clean(tag.value)}`).join(' ') || '-'}`);
  for (const entry of event.entries ?? []) {
    if (entry.type === 'message') lines.push(`message: ${clean(entry.data?.formatted ?? entry.data?.message, 600)}`);
    if (entry.type !== 'exception') continue;
    for (const value of entry.data?.values ?? []) {
      lines.push(`exception: ${clean(value.type)}: ${clean(value.value, 1000)}`);
      // Sentry lists the oldest call first; the throwing line is the one wanted first.
      for (const frame of [...(value.stacktrace?.frames ?? [])].reverse() as Frame[]) {
        if (frame.inApp) lines.push(`  ${clean(frame.filename)}:${frame.lineNo ?? '?'} ${clean(frame.function ?? '?')}`);
      }
    }
  }
  return lines.join('\n');
}

export function axiomRequest(apl: string, since: number) {
  return {
    url: 'https://api.axiom.co/v1/datasets/_apl?format=tabular',
    body: { apl, startTime: `now-${since}s`, endTime: 'now' },
  };
}

/** Real events only, every event with `tests`, or only the test site's. */
export type Which = 'real' | 'all' | 'test-site';
export const KEPT: Record<Which, string> = { real: REAL_ONLY, all: '', 'test-site': '| where column_ifexists("test", "") == "julia-test"' };

export const countsApl = (which: Which = 'real') => `['${AXIOM_DATASET}'] ${KEPT[which]} | summarize n=count(), last=max(_time) by event, outcome=column_ifexists("outcome", ""), action=column_ifexists("action", ""), browser=column_ifexists("browser", "") | order by event asc, n desc`;
/** Boot events are frequent and say nothing beyond their count. */
export const latestApl = (which: Which = 'real') => `['${AXIOM_DATASET}'] ${KEPT[which]} | where event != "julia-next.boot" | where column_ifexists("action", "") != "shopping-timing" | order by _time desc | limit 200`;

export type Row = Record<string, unknown>;

/** Axiom's tabular answer, one array per column, as one object per row. */
export function rows(answer: { status?: { isPartial?: boolean }; tables?: { fields: { name: string }[]; columns?: unknown[][] }[] }): Row[] {
  if (answer.status?.isPartial) throw new Error('Axiom answered with only part of the events');
  const table = answer.tables?.[0];
  if (!table) throw new Error('Axiom answered without a table');
  const columns = table.columns ?? [];
  return (columns[0] ?? []).map((_, row) => Object.fromEntries(table.fields.map((field, column) => [field.name, columns[column][row]])));
}

export function formatCounts(counts: Row[]): string {
  return counts.map(row =>
    `${clean(row.event)}${row.action ? ` ${clean(row.action)}` : ''}${row.outcome ? ` outcome=${clean(row.outcome)}` : ''}${row.browser ? ` browser=${clean(row.browser)}` : ''}  x${row.n}  last ${row.last}`,
  ).join('\n');
}

const SHOWN_FIELDS = ['action', 'outcome', 'code', 'count', 'via', 'tried', 'page', 'jsonld', 'found', 'ms', 'ingredients', 'steps', 'lostSpaces', 'flags', 'unitsPutBack', 'weightsPutBack', 'gone', 'stage', 'status', 'commit', 'test', 'browser'];

/** The newest `each` events of every event name, with the named fields only. */
export function formatLatest(events: Row[], each = 3): string {
  const seen = new Map<unknown, number>();
  const lines: string[] = [];
  for (const event of events) {
    const count = seen.get(event.event) ?? 0;
    if (count >= each) continue;
    seen.set(event.event, count + 1);
    const fields = SHOWN_FIELDS.filter(key => ['string', 'number'].includes(typeof event[key]) && event[key] !== '')
      // Printed as `why`: `code=` is what an address calls a sign-in code, and `redact` hides it.
      .map(key => `${key === 'code' ? 'why' : key}=${clean(event[key], key === 'commit' ? 8 : 80)}`);
    lines.push(`${event._time} ${clean(event.event)} ${fields.join(' ')}`.trimEnd());
  }
  return lines.join('\n');
}

/** What a preview built for the temporary branch can report, from the project's env vars. */
export function previewSignals(envs: { key: string; target?: string | string[]; gitBranch?: string | null }[], branch: string): string[] {
  const set = (key: string) => envs.some(env => env.key === key && [env.target ?? []].flat().includes('preview') && (!env.gitBranch || env.gitBranch === branch));
  return [
    'Preview errors do NOT go to Sentry (only production sends them): an error in this run’s journeys is not seen there.',
    set('AXIOM_TOKEN') && set('AXIOM_DATASET')
      ? 'Preview events go to Axiom; this check does not read them.'
      : 'Preview events do NOT go to Axiom (AXIOM_TOKEN and AXIOM_DATASET are not set for preview).',
  ];
}
