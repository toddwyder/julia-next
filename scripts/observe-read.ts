// How `pnpm observe` and `pnpm triage` read Sentry and Axiom: tokens from 1Password, and the
// requests. The values read are remembered in `secrets`, so that nothing printed holds one.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  axiomRequest, issuesUrl, latestEventUrl, nextPage, rows, type Issue, type Row, type SentryEvent,
} from './observe-plan.ts';

export const secrets: string[] = [];

export async function onePassword(item: string, field: string): Promise<string> {
  const { stdout } = await promisify(execFile)('op', ['item', 'get', item, '--vault', 'Moneypenny', '--fields', field, '--reveal'], { timeout: 60_000 });
  const value = stdout.trim();
  if (!value) throw new Error(`1Password item ${item} has no ${field}`);
  secrets.push(value);
  return value;
}

export const sentryToken = () => onePassword('Julia Sentry', 'SENTRY_AUTH_TOKEN');

export async function request(url: string, token: string, body?: unknown): Promise<Response> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host}${new URL(url).pathname} answered ${response.status}`);
  return response;
}

export async function issues(token: string, query: '' | 'is:unresolved'): Promise<Issue[]> {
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

export const latestEvent = async (token: string, id: string) => (await request(latestEventUrl(id), token)).json() as Promise<SentryEvent>;

/** A function that runs one Axiom query over the last `since` seconds. */
export async function axiomReader(since: number): Promise<(apl: string) => Promise<Row[]>> {
  const token = await onePassword('Julia Axiom', 'AXIOM_TOKEN');
  return async apl => {
    const { url, body } = axiomRequest(apl, since);
    return rows(await (await request(url, token, body)).json() as Parameters<typeof rows>[0]);
  };
}
