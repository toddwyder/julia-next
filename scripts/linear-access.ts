// How scripts sign in to Linear. The first of these that works:
//   1. LINEAR_API_KEY
//   2. the "Julia controller" Linear app in ~/.config/julia-agents/keys.json, a new token each run
//   3. the 1Password item "Julia Linear"
// The token is kept in memory only. Every secret read goes into `secrets`, so that nothing printed
// holds one, and no error here repeats what a file or an answer said.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { onePassword, secrets } from './observe-read.ts';

export type Sources = {
  env: Record<string, string | undefined>;
  keys(): Promise<string>;
  fetch: typeof fetch;
  onePassword(item: string, field: string): Promise<string>;
  secrets: string[];
};

const real: Sources = {
  env: process.env,
  keys: () => readFile(join(homedir(), '.config/julia-agents/keys.json'), 'utf8'),
  fetch: (url, init) => fetch(url, init),
  onePassword,
  secrets,
};

/** A new token for the Linear app, by the client credentials exchange. */
async function appToken(sources: Sources): Promise<string> {
  let keys: Record<string, unknown>;
  try {
    keys = JSON.parse(await sources.keys());
  } catch {
    // A parse error quotes the file, so it is not passed on.
    throw new Error('keys.json is missing or is not JSON');
  }
  const { LINEAR_CLIENT_ID: id, LINEAR_CLIENT_SECRET: secret, LINEAR_OAUTH_SCOPE: scope } = keys ?? {};
  if (typeof id !== 'string' || typeof secret !== 'string' || typeof scope !== 'string') throw new Error('keys.json lacks a LINEAR_ value');
  sources.secrets.push(secret);
  const response = await sources.fetch('https://api.linear.app/oauth/token', {
    method: 'POST', signal: AbortSignal.timeout(30_000),
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret, scope: scope.trim().split(/[\s,]+/).join(',') }),
  });
  const answer = await response.json().catch(() => null) as { access_token?: unknown } | null;
  if (!response.ok || typeof answer?.access_token !== 'string') throw new Error(`Linear answered ${response.status} to the app sign-in`);
  sources.secrets.push(answer.access_token);
  return answer.access_token;
}

/** The Authorization header for Linear's API. */
export async function linearAuthorization(sources: Sources = real): Promise<string> {
  const given = sources.env.LINEAR_API_KEY;
  if (given) {
    sources.secrets.push(given);
    return given;
  }
  let app: string;
  try {
    return `Bearer ${await appToken(sources)}`;
  } catch (error) {
    app = (error as Error).message;
  }
  try {
    const key = await sources.onePassword('Julia Linear', 'LINEAR_API_KEY');
    sources.secrets.push(key);
    return key;
  } catch {
    throw new Error(`no LINEAR_API_KEY, ${app}, and 1Password has no "Julia Linear" item`);
  }
}
