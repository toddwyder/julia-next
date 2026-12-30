// `pnpm vercel-cap` warns before Vercel's free plan refuses new deployments: it allows 100 in
// 24 hours, shared by every project of the account, so it counts them all and says how many each
// made.
//
//   pnpm vercel-cap
//
// It ends 0 below 70, 3 at 70 to 89 (getting close), 4 at 90 or more (nearly full) or when one of
// the last 5 deployments was refused for the limit, and 2 when it could not read Vercel. Exit 2 is
// also sent to Axiom, where `pnpm observe` shows it as `stage=vercel-cap outcome=failed`;
// JULIA_VERCEL_CAP_TEST=1 marks that event as a test.
//
// The limit is advice about previews and builder branches only: releases and rollbacks of the real
// Julia are always allowed.
//
// The count is a floor. Vercel does not list a deleted deployment, does not document whether the
// 24 hours roll, and may never list an attempt it blocks. It has listed more than 100 in 24 hours, so the time a
// slot frees is an estimate.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { PROJECT, redact } from './live-check-plan.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword, request, secrets } from './observe-read.ts';

const LIMIT = 100;
const CLOSE = 70;
const NEARLY_FULL = 90;
const DAY_MS = 24 * 60 * 60_000;
const REFUSED = 'api-deployments-free-per-day';
const PAUSE = 'pause previews and builder branches';
const ALWAYS = 'releases and rollbacks of the real Julia are always allowed';

export type Deployment = {
  created: number;
  /** The project's name. */
  name?: string;
  state?: string;
  errorCode?: string;
  errorMessage?: string;
  meta?: { githubCommitRef?: string };
};

export type Vercel = {
  token: () => Promise<string>;
  get: (url: string, token: string) => Promise<Response>;
  /** Tells `pnpm observe` that Vercel could not be read. */
  unreadable?: () => Promise<void>;
};

/** Newest first, back to the first one older than `since`, and never fewer than the first page. */
async function deploymentsSince(vercel: Vercel, since: number): Promise<Deployment[]> {
  const token = await vercel.token();
  const all: Deployment[] = [];
  let until: number | null = null;
  for (let page = 0; page < 20; page += 1) {
    const url = new URL('https://api.vercel.com/v6/deployments');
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

/** The names with the most first, as "name (count)". */
function busiest(names: string[], most = Infinity): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name, count]) => `${name} (${count})`).join(', ');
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
    parts.push(`by project ${busiest(recent.map(one => one.name ?? 'unknown project'))}`);
    parts.push(`most used by ${busiest(recent.map(one => one.meta?.githubCommitRef ?? 'unknown branch'), 3)}`);
  }

  let code: 0 | 3 | 4 = 0;
  if (newestFirst.slice(0, 5).some(refused)) {
    code = 4;
    parts.push(`Vercel refused a recent deployment for its limit, ${PAUSE}`, ALWAYS);
  } else if (recent.length >= NEARLY_FULL) {
    code = 4;
    parts.push(`nearly full, ${PAUSE}`, ALWAYS);
  } else if (recent.length >= CLOSE) {
    code = 3;
    parts.push('getting close, cut disposable previews', ALWAYS);
  }
  return { line: parts.join('; '), code };
}

export async function run(vercel: Vercel, now: number): Promise<{ line: string; code: 0 | 2 | 3 | 4 }> {
  try {
    return report(await deploymentsSince(vercel, now - DAY_MS), now);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // A report that cannot be sent must not change the answer.
    await vercel.unreadable?.().catch(() => console.error('Could not send the failure to Axiom'));
    return { line: redact(`Could not read Vercel: ${reason}`, secrets), code: 2 };
  }
}

async function tellObserve(): Promise<void> {
  const env = { AXIOM_TOKEN: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
  const test = process.env.JULIA_VERCEL_CAP_TEST === '1' ? 'yes' : undefined;
  const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'test'], { stage: 'vercel-cap', outcome: 'failed', test }, { env });
  if (sent.status !== 'sent') throw new Error(`Axiom answered ${sent.status}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { line, code } = await run({
    token: () => onePassword('Vercel Personal Access Token', 'credential'),
    get: request,
    unreadable: tellObserve,
  }, Date.now());
  console.log(redact(line, secrets));
  process.exitCode = code;
}
