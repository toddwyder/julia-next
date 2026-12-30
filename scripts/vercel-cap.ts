// `pnpm vercel-cap` warns before Vercel's free plan refuses new deployments: it allows 100 in
// 24 hours, shared by every project of the account, so it counts them all and says how many each
// made.
//
// Vercel does not list a deployment that was deleted, and the limit may still count it. So the
// deployment records Vercel's bot left on GitHub for the same 24 hours are read too (through `gh`),
// and the larger of the two counts is used. When GitHub cannot be read, Vercel's is used and the
// line says so. The per-project and per-branch counts are Vercel's.
//
//   pnpm vercel-cap
//
// It ends 0 below 70, 3 at 70 to 89 (getting close), 4 at 90 or more (nearly full) or when one of
// the last 5 deployments of those 24 hours was refused for the limit, and 2 when it could not read Vercel. A failed
// read is also sent to Axiom, where `pnpm observe` shows it as `outcome=failed` with
// `stage=vercel-cap` for Vercel or `stage=vercel-cap-github` for GitHub; JULIA_VERCEL_CAP_TEST=1
// marks that event as a test.
//
// The limit is advice about previews and builder branches only: releases and rollbacks of the real
// Julia are always allowed.
//
// The count is a floor. Vercel does not document whether the 24 hours roll, and an attempt it
// blocks may appear in neither list. It has listed more than 100 in 24 hours, so the time a slot
// frees is an estimate.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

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

export type GithubDeployment = { created_at: string; creator?: { login?: string } | null; environment?: string };

export type Vercel = {
  token: () => Promise<string>;
  get: (url: string, token: string) => Promise<Response>;
  /** One page of the repository's GitHub deployment records, newest first, 100 to a page. */
  github: (page: number) => Promise<GithubDeployment[]>;
  /** Tells `pnpm observe` what could not be read. */
  unreadable?: (stage: 'vercel-cap' | 'vercel-cap-github') => Promise<void>;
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

/** When Vercel's bot recorded each deployment on GitHub since `since`, and under which environment. */
async function githubSince(vercel: Vercel, since: number): Promise<{ at: number; environment: string }[]> {
  const made: { at: number; environment: string }[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const records = await vercel.github(page);
    if (!Array.isArray(records) || records.some(one => Number.isNaN(Date.parse(one.created_at)))) {
      throw new Error('GitHub answered without a list of dated deployments');
    }
    made.push(...records.filter(one => one.creator?.login === 'vercel[bot]')
      .map(one => ({ at: Date.parse(one.created_at), environment: one.environment ?? 'unknown' })));
    if (records.length < 100 || records.some(one => Date.parse(one.created_at) <= since)) return made.filter(one => one.at > since);
  }
  throw new Error('GitHub has more pages of deployments than were read');
}

/** The names with the most first, as "name (count)". */
function busiest(names: string[], most = Infinity): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name, count]) => `${name} (${count})`).join(', ');
}

const refused = (one: Deployment) =>
  one.errorCode === REFUSED || (one.state === 'ERROR' && /rate.?limit/i.test(one.errorMessage ?? ''));

/** `github` is when each of its records was made, or why they could not be read. */
export function report(deployments: Deployment[], now: number, github?: number[] | Error, environments: string[] = []): { line: string; code: 0 | 3 | 4 } {
  const newestFirst = deployments.toSorted((a, b) => b.created - a.created);
  const recent = newestFirst.filter(one => one.created > now - DAY_MS);
  const recorded = Array.isArray(github) ? github.filter(at => at > now - DAY_MS).sort((a, b) => b - a) : [];
  const used = recorded.length > recent.length ? recorded : recent.map(one => one.created);
  const count = used.length;
  const parts = [`Vercel deployments in the last 24 hours: ${count} of ${LIMIT}`];
  if (Array.isArray(github)) {
    parts.push(`Vercel lists ${recent.length}, GitHub records ${recorded.length} (difference ${Math.abs(recorded.length - recent.length)}), using ${count}`);
  } else if (github) {
    parts.push(`GitHub could not be read (${github.message}), using Vercel's ${count}`);
  }

  // The oldest in the window, or past the limit the one whose leaving brings the count under it.
  const next = used[Math.min(count, LIMIT) - 1];
  if (next) {
    const frees = new Date(next + DAY_MS).toISOString().slice(0, 16).replace('T', ' ');
    parts.push(`next slot frees ${frees} UTC`);
  }
  if (recent.length) {
    parts.push(`by project ${busiest(recent.map(one => one.name ?? 'unknown project'))}`);
    parts.push(`most used by ${busiest(recent.map(one => one.meta?.githubCommitRef ?? 'unknown branch'), 3)}`);
  }

  // With a second project on the repository, GitHub's records name each one's environments. That is
  // where its deployments show: the stored token lists the real Julia's only.
  if (environments.some(name => name.includes(' – '))) parts.push(`GitHub records by environment ${busiest(environments)}`);

  let code: 0 | 3 | 4 = 0;
  if (recent.slice(0, 5).some(refused)) {
    code = 4;
    parts.push(`Vercel refused a recent deployment for its limit, ${PAUSE}`, ALWAYS);
  } else if (count >= NEARLY_FULL) {
    code = 4;
    parts.push(`nearly full, ${PAUSE}`, ALWAYS);
  } else if (count >= CLOSE) {
    code = 3;
    parts.push('getting close, cut disposable previews', ALWAYS);
  }
  return { line: parts.join('; '), code };
}

const reasonFor = (error: unknown) => error instanceof Error ? error.message : String(error);

/** `partial`: GitHub could not be read, so the count may be far too low. */
export async function run(vercel: Vercel, now: number): Promise<{ line: string; code: 0 | 2 | 3 | 4; partial?: true }> {
  // A report that cannot be sent must not change the answer.
  const tell = (stage: 'vercel-cap' | 'vercel-cap-github') =>
    vercel.unreadable?.(stage).catch(() => console.error('Could not send the failure to Axiom'));
  let deployments: Deployment[];
  try {
    deployments = await deploymentsSince(vercel, now - DAY_MS);
  } catch (error) {
    await tell('vercel-cap');
    return { line: redact(`Could not read Vercel: ${reasonFor(error)}`, secrets), code: 2 };
  }
  let github: number[] | Error;
  let environments: string[] = [];
  try {
    const records = await githubSince(vercel, now - DAY_MS);
    github = records.map(one => one.at);
    environments = records.map(one => one.environment);
  } catch (error) {
    await tell('vercel-cap-github');
    github = new Error(redact(reasonFor(error).split('\n')[0], secrets));
  }
  return { ...report(deployments, now, github, environments), ...(github instanceof Error && { partial: true as const }) };
}

async function githubDeployments(page: number): Promise<GithubDeployment[]> {
  const path = `repositories/${PROJECT.repoId}/deployments?per_page=100&page=${page}`;
  // What gh said is the reason; the error's own first line is only the command.
  const { stdout } = await promisify(execFile)('gh', ['api', path], { timeout: 30_000, maxBuffer: 10_000_000 })
    .catch((error: Error & { stderr?: string }) => { throw new Error(error.stderr?.trim() || error.message); });
  return JSON.parse(stdout) as GithubDeployment[];
}

async function tellObserve(stage: string): Promise<void> {
  const env = { AXIOM_TOKEN: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
  const test = process.env.JULIA_VERCEL_CAP_TEST === '1' ? 'yes' : undefined;
  const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'test'], { stage, outcome: 'failed', test }, { env });
  if (sent.status !== 'sent') throw new Error(`Axiom answered ${sent.status}`);
}

export const liveVercel: Vercel = {
  token: () => onePassword('Vercel Personal Access Token', 'credential'),
  get: request,
  github: githubDeployments,
  unreadable: tellObserve,
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { line, code } = await run(liveVercel, Date.now());
  console.log(redact(line, secrets));
  process.exitCode = code;
}
