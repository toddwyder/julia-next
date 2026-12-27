// `pnpm observe` shows what production logged: Sentry issues and Axiom events.
//
// Run it before fixing a bug in production behaviour and after a merge:
//   pnpm observe                                 unresolved Sentry issues (14d) and Axiom events (24h)
//   pnpm observe --issue <id>                    the latest event of one issue
//   pnpm observe --since 1h --fail-on-errors     ends 1 if production logged an error in the last hour
//
// It reads its own tokens from 1Password. It ends 2 when it could not read what was asked for,
// which is not the same as finding nothing.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  AXIOM_DATASET, axiomRequest, classify, COUNTS_APL, formatCounts, formatEvent, formatIssue, formatLatest,
  issuesUrl, LATEST_APL, latestEventUrl, nextPage, parseArgs, redact, rows, seenSince, SENTRY_ORG,
  SENTRY_PROJECT, type Command, type Issue, type SentryEvent,
} from './observe-plan.ts';

const DAY = 86400;
const secrets: string[] = [];
const say = (line: string) => console.log(redact(line, secrets));

async function onePassword(item: string, field: string): Promise<string> {
  const { stdout } = await promisify(execFile)('op', ['item', 'get', item, '--vault', 'Moneypenny', '--fields', field, '--reveal'], { timeout: 60_000 });
  const value = stdout.trim();
  if (!value) throw new Error(`1Password item ${item} has no ${field}`);
  secrets.push(value);
  return value;
}

async function request(url: string, token: string, body?: unknown): Promise<Response> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname} answered ${response.status}`);
  return response;
}

async function issues(token: string, query: '' | 'is:unresolved'): Promise<Issue[]> {
  const all: Issue[] = [];
  let url: string | null = issuesUrl(query);
  for (let page = 0; url; page += 1) {
    if (page === 10) throw new Error('Sentry has more than 1000 issues; not all were read');
    const response: Response = await request(url, token);
    all.push(...await response.json() as Issue[]);
    url = nextPage(response.headers.get('link'));
  }
  return all;
}

const latestEvent = async (token: string, id: string) => (await request(latestEventUrl(id), token)).json() as Promise<SentryEvent>;

/** A list does not carry the release, so it comes from each issue's latest event. */
async function show(token: string, listed: Issue[]) {
  if (!listed.length) say('none');
  for (const [index, issue] of listed.entries()) {
    const release = index < 20 ? (await latestEvent(token, issue.id)).release?.version?.slice(0, 8) : undefined;
    say(formatIssue(issue, release));
  }
}

async function sentryListing(since: number | undefined) {
  const token = await onePassword('Julia Sentry', 'SENTRY_AUTH_TOKEN');
  const unresolved = await issues(token, 'is:unresolved');
  const { errors, info, other } = classify(seenSince(unresolved, Date.now() - (since ?? 14 * DAY) * 1000));
  say(`Sentry ${SENTRY_ORG}/${SENTRY_PROJECT}: unresolved issues seen in the last ${span(since ?? 14 * DAY)}`);
  say('\nerrors');
  await show(token, errors);
  if (other.length) {
    say('\nother levels');
    await show(token, other);
  }
  say('\ninfo');
  await show(token, info);
}

/** The errors of any status seen in the window. */
async function errorCheck(since: number): Promise<boolean> {
  const from = Date.now() - since * 1000;
  const token = await onePassword('Julia Sentry', 'SENTRY_AUTH_TOKEN');
  const { errors } = classify(seenSince(await issues(token, ''), from));
  say(`Sentry ${SENTRY_ORG}/${SENTRY_PROJECT}: errors in the last ${span(since)}`);
  await show(token, errors);
  if (errors.length) say(`\n${errors.length} error issue(s). Detail: pnpm observe --issue <id>`);
  return !errors.length;
}

async function axiomListing(since: number) {
  const token = await onePassword('Julia Axiom', 'AXIOM_TOKEN');
  const query = async (apl: string) => {
    const { url, body } = axiomRequest(apl, since);
    return rows(await (await request(url, token, body)).json() as Parameters<typeof rows>[0]);
  };
  const [counts, latest] = [await query(COUNTS_APL), await query(LATEST_APL)];
  say(`Axiom ${AXIOM_DATASET}: events in the last ${span(since)}`);
  say(counts.length ? formatCounts(counts) : 'none');
  if (latest.length) say(`\nlatest of each (boot left out)\n${formatLatest(latest)}`);
}

function span(seconds: number): string {
  if (seconds % DAY === 0 && seconds > DAY) return `${seconds / DAY}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

async function main(command: Command): Promise<number> {
  if (command.failOnErrors) return await errorCheck(command.since!) ? 0 : 1;
  if (command.issue) {
    const token = await onePassword('Julia Sentry', 'SENTRY_AUTH_TOKEN');
    say(`Sentry issue ${command.issue}`);
    say(formatEvent(await latestEvent(token, command.issue)));
    return 0;
  }
  // Each source is read on its own, so that one that cannot be read does not hide the other.
  let code = 0;
  const sources = [
    ...(command.axiomOnly ? [] : [() => sentryListing(command.since)]),
    () => axiomListing(command.since ?? DAY),
  ];
  for (const [index, source] of sources.entries()) {
    if (index) say('');
    try { await source(); } catch (error) {
      say(`Could not read: ${error instanceof Error ? error.message : String(error)}`);
      code = 2;
    }
  }
  return code;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exitCode = 2;
}
