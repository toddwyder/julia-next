// `pnpm vercel-cap` warns before Vercel's free plan refuses new deployments: it allows 100 in
// 24 hours.
//
//   pnpm vercel-cap
//
// It ends 0 below 70, 3 at 70 to 89 (getting close), 4 at 90 or more (nearly full) or when one of
// the last 5 deployments was refused for the limit, and 2 when it could not read Vercel.
//
// The count is a floor. Vercel does not document whether the 24 hours roll, and an attempt it
// blocks may never appear in the list. It has listed more than 100 in 24 hours, so the time a
// slot frees is an estimate.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROJECT, redact } from './live-check-plan.ts';
import { onePassword, request, secrets } from './observe-read.ts';

const LIMIT = 100;
const CLOSE = 70;
const NEARLY_FULL = 90;
const DAY_MS = 24 * 60 * 60_000;
const REFUSED = 'api-deployments-free-per-day';

export type Deployment = {
  created: number;
  state?: string;
  errorCode?: string;
  errorMessage?: string;
  meta?: { githubCommitRef?: string };
};

export type Vercel = {
  token: () => Promise<string>;
  get: (url: string, token: string) => Promise<Response>;
};

/** Newest first, back to the first one older than `since`, and never fewer than the first page. */
async function deploymentsSince(vercel: Vercel, since: number): Promise<Deployment[]> {
  const token = await vercel.token();
  const all: Deployment[] = [];
  let until: number | null = null;
  for (let page = 0; page < 20; page += 1) {
    const url = new URL('https://api.vercel.com/v6/deployments');
    url.searchParams.set('projectId', PROJECT.id);
    url.searchParams.set('teamId', PROJECT.teamId);
    url.searchParams.set('limit', '100');
    if (until !== null) url.searchParams.set('until', String(until));
    const answer = await (await vercel.get(url.href, token)).json() as {
      deployments?: Deployment[];
      pagination?: { next?: number | null };
    };
    if (!Array.isArray(answer.deployments) || answer.deployments.some(one => typeof one.created !== 'number')) {
      throw new Error('Vercel answered without a list of dated deployments');
    }
    all.push(...answer.deployments);
    until = answer.pagination?.next ?? null;
    if (until === null || answer.deployments.some(one => one.created <= since)) return all;
  }
  throw new Error('Vercel has more pages of deployments than were read');
}

const refused = (one: Deployment) =>
  one.errorCode === REFUSED || (one.state === 'ERROR' && /rate.?limit/i.test(one.errorMessage ?? ''));

export function report(deployments: Deployment[], now: number): { line: string; code: 0 | 3 | 4 } {
  const newestFirst = deployments.toSorted((a, b) => b.created - a.created);
  const recent = newestFirst.filter(one => one.created > now - DAY_MS);
  const parts = [`Vercel deployments in the last 24 hours: ${recent.length} of ${LIMIT}`];

  // The oldest in the window, or past the limit the one whose leaving brings the count under it.
  const next = recent[Math.min(recent.length, LIMIT) - 1];
  if (next) {
    const frees = new Date(next.created + DAY_MS).toISOString().slice(0, 16).replace('T', ' ');
    parts.push(`next slot frees ${frees} UTC`);
    const branches = new Map<string, number>();
    for (const one of recent) {
      const branch = one.meta?.githubCommitRef ?? 'unknown branch';
      branches.set(branch, (branches.get(branch) ?? 0) + 1);
    }
    const busiest = [...branches].sort((a, b) => b[1] - a[1]).slice(0, 3);
    parts.push(`most used by ${busiest.map(([branch, count]) => `${branch} (${count})`).join(', ')}`);
  }

  let code: 0 | 3 | 4 = 0;
  if (newestFirst.slice(0, 5).some(refused)) {
    code = 4;
    parts.push('Vercel refused a recent deployment for its limit, stop pushing to builder branches');
  } else if (recent.length >= NEARLY_FULL) {
    code = 4;
    parts.push('nearly full, stop pushing to builder branches');
  } else if (recent.length >= CLOSE) {
    code = 3;
    parts.push('getting close');
  }
  return { line: parts.join('; '), code };
}

export async function run(vercel: Vercel, now: number): Promise<{ line: string; code: 0 | 2 | 3 | 4 }> {
  try {
    return report(await deploymentsSince(vercel, now - DAY_MS), now);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { line: redact(`Could not read Vercel: ${reason}`, secrets), code: 2 };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { line, code } = await run({
    token: () => onePassword('Vercel Personal Access Token', 'credential'),
    get: request,
  }, Date.now());
  console.log(redact(line, secrets));
  process.exitCode = code;
}
