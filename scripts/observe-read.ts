// How `pnpm observe` and `pnpm triage` read Sentry and Axiom: tokens from this server's
// ~/.config/julia-agents/keys.json, or else from 1Password, whose reads are few a day (JUL-519), and
// the requests. The values read are remembered in `secrets`, so that nothing printed holds one.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import {
  AXIOM_DATASET, axiomRequest, issuesUrl, latestEventUrl, nextPage, rows, type Issue, type Row, type SentryEvent,
} from './observe-plan.ts';

export const secrets: string[] = [];

export async function onePassword(item: string, field: string): Promise<string> {
  const { stdout } = await promisify(execFile)('op', ['item', 'get', item, '--vault', 'Moneypenny', '--fields', field, '--reveal'], { timeout: 60_000 });
  const value = stdout.trim();
  if (!value) throw new Error(`1Password item ${item} has no ${field}`);
  secrets.push(value);
  return value;
}

type KeySources = {
  keys: () => Promise<string>;
  onePassword: typeof onePassword;
  /** Tells `pnpm observe` that the keys file is there and cannot be used. */
  broken: (axiomToken: string) => Promise<void>;
};

const realKeys: KeySources = {
  keys: () => readFile(join(homedir(), '.config/julia-agents/keys.json'), 'utf8'),
  onePassword,
  async broken(AXIOM_TOKEN) {
    const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome'], { stage: 'agent-keys', outcome: 'failed' }, { env: { AXIOM_TOKEN, AXIOM_DATASET } });
    if (sent.status !== 'sent') throw new Error(`Axiom answered ${sent.status}`);
  },
};

/** The key named `field` in the keys file, or else the same field of the 1Password `item`. */
export async function keptKey(item: string, field: string, sources: KeySources = realKeys): Promise<string> {
  let broken = false;
  try {
    const value: unknown = JSON.parse(await sources.keys())?.[field];
    if (typeof value === 'string' && value) {
      secrets.push(value);
      return value;
    }
  } catch (error) {
    // No file is how a machine without one looks. A parse error quotes the file, so none is shown.
    broken = (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
  const value = await sources.onePassword(item, field);
  if (broken) {
    console.error('keys.json cannot be read, so the key came from 1Password');
    const axiom = field === 'AXIOM_TOKEN' ? value : await sources.onePassword('Julia Axiom', 'AXIOM_TOKEN');
    await sources.broken(axiom).catch(() => console.error('Could not send the failure to Axiom'));
  }
  return value;
}

export const sentryToken = () => keptKey('Julia Sentry', 'SENTRY_AUTH_TOKEN');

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
  const token = await keptKey('Julia Axiom', 'AXIOM_TOKEN');
  return async apl => {
    const { url, body } = axiomRequest(apl, since);
    return rows(await (await request(url, token, body)).json() as Parameters<typeof rows>[0]);
  };
}
