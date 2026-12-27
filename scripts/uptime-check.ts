// `pnpm uptime` asks the live site whether it is up. It needs no account, token or install.
//
//   GET  /                    200 and the page titled Julia
//   GET  /api/health          200 and {"status":"ok"}; a Node function has to run for this one
//   POST /api/recipe-events   401, its answer to a caller who is not signed in; nothing is recorded
//
// It ends 0 when all three hold and 1 when one does not. Each request gets 10 seconds.
// It prints one line when the site goes down and one when it recovers, and nothing while neither
// changes. In a terminal it also prints the reason for an outage that is still going on.
// What it last saw is in ~/.julia-uptime-state.json.
//
// To run it every 5 minutes on this machine, `crontab -e` and add the line below, with the
// repository's main checkout (not a worktree, which gets removed) and Node 24. `/usr/bin/node` here is
// older and cannot run TypeScript.
//
//   */5 * * * * cd /home/ubuntu/julia-next && /usr/local/bin/node scripts/uptime-check.ts >> $HOME/julia-uptime.log 2>&1
//
// The log then holds only the changes: `tail ~/julia-uptime.log`. Nothing sends them anywhere.
//
// JULIA_UPTIME_URL and JULIA_UPTIME_STATE point it at another site and another state file.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SITE = 'https://julia-next-hazel.vercel.app';
const STATE_FILE = join(homedir(), '.julia-uptime-state.json');
const TIMEOUT_MS = 10_000;

type Probe = { path: string; method: 'GET' | 'POST'; status: number; holds?: (body: string) => boolean };

const PROBES: Probe[] = [
  { path: '/', method: 'GET', status: 200, holds: body => body.includes('<title>Julia</title>') },
  { path: '/api/health', method: 'GET', status: 200, holds: body => JSON.parse(body)?.status === 'ok' },
  { path: '/api/recipe-events', method: 'POST', status: 401 },
];

type State = { down?: { since: string; reason: string } };

export type Run = {
  site: string;
  stateFile: string;
  fetch: typeof fetch;
  now: () => Date;
  say: (line: string) => void;
  verbose: boolean;
};

/** Why this probe failed, or nothing. */
async function ask(site: string, request: typeof fetch, { path, method, status, holds }: Probe): Promise<string | undefined> {
  try {
    const response = await request(new URL(path, site), { method, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await response.text();
    if (response.status !== status) return `${path} answered HTTP ${response.status}`;
    let right = false;
    try { right = holds?.(body) ?? true; } catch { /* a body that cannot be read is wrong */ }
    return right ? undefined : `${path} answered with the wrong content`;
  } catch (error) {
    const { name, message, cause } = error as Error;
    if (name === 'TimeoutError') return `${path} did not answer within ${TIMEOUT_MS / 1000}s`;
    return `${path} could not be reached: ${((cause as Error | undefined)?.message || message).replace(/\s+/g, ' ')}`;
  }
}

async function readState(file: string): Promise<State> {
  try { return JSON.parse(await readFile(file, 'utf8')) ?? {}; } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

async function writeState(file: string, state: State) {
  await writeFile(`${file}.${process.pid}.tmp`, `${JSON.stringify(state)}\n`);
  await rename(`${file}.${process.pid}.tmp`, file);
}

export async function run({ site, stateFile, fetch: request, now, say, verbose }: Run): Promise<0 | 1> {
  const [reason] = (await Promise.all(PROBES.map(probe => ask(site, request, probe)))).filter(Boolean);
  const { down } = await readState(stateFile);
  const at = now().toISOString();
  if (!reason) {
    if (down) {
      say(`recovered at ${at}: was down since ${down.since} (${down.reason})`);
      await writeState(stateFile, {});
    }
    return 0;
  }
  if (!down) {
    say(`DOWN since ${at}: ${reason}`);
    await writeState(stateFile, { down: { since: at, reason } });
  } else if (verbose) {
    say(`still DOWN since ${down.since}: ${reason}`);
  }
  return 1;
}

if (import.meta.main) {
  process.exitCode = await run({
    site: process.env.JULIA_UPTIME_URL || SITE,
    stateFile: process.env.JULIA_UPTIME_STATE || STATE_FILE,
    fetch,
    now: () => new Date(),
    say: line => console.log(line),
    verbose: Boolean(process.stdout.isTTY),
  });
}
