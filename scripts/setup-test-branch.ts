// Sets up the test site (JUL-511): one permanent branch of the real Julia's Vercel project, with
// settings of its own that only that branch's builds get. It changes no setting of the real Julia,
// and checks that by name before and after. A rerun updates what is there.
//
//   node scripts/setup-test-branch.ts
//
// The key is the 1Password item `Vercel Personal Access Token`, which reaches that project only.
// The branch has to be on GitHub already. The first time, push it by hand
// (`git push origin origin/main:refs/heads/preview/test-site`; that build fails, having no settings
// yet), run this, then publish with scripts/publish-test-site.ts. Settings reach the site with the
// next publish. No value is ever printed. Exit 0: done. 1: a step failed,
// and `pnpm observe` shows it as stage=test-site-setup.
import { resolve } from 'node:path';

import { TEST_SITE_ADDRESS, TEST_SITE_BRANCH, TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import { PROJECT } from './live-check-plan.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { aiKeyValue } from './provision-test-site.ts';
import { ensureAuthorisedDomain } from './provision-firebase.mjs';
import { reportFailure } from './publish-test-site.ts';
import { Refusal, safeMessage } from './safe-error.ts';

// Google's free allowance for the current Flash model in the test project: 20 requests a day.
const READS_PER_DAY = '20';
// The test site's own model: the real Julia's default did not answer on the test project's free key
// (30 Dec: five tries, timeouts and 503). The lighter one answers, and reads less well.
const MODEL = 'gemini-flash-lite-latest';

type Variable = { key: string; value: string; secret?: boolean };
type Setting = { key: string; target?: string[]; gitBranch?: string | null };

/** The body Vercel takes: every setting for the test site's branch, and for no other build. */
export function branchSettings(variables: Variable[]) {
  return variables.map(({ key, value, secret }) => ({
    key, value, type: secret ? 'sensitive' : 'plain', target: ['preview'], gitBranch: TEST_SITE_BRANCH,
  }));
}

/** The names of the settings the real Julia and ordinary previews get: everything not on the branch. */
export const otherNames = (settings: Setting[]) => settings
  .filter(one => one.gitBranch !== TEST_SITE_BRANCH)
  .map(one => `${one.key} [${one.target?.join(',')}]${one.gitBranch ? ` ${one.gitBranch}` : ''}`)
  .sort();

async function vercel<Answer>(token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`https://api.vercel.com${path}${path.includes('?') ? '&' : '?'}teamId=${PROJECT.teamId}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => ({})) as { error?: { code?: string } };
  // Vercel's words can quote what was sent, so only its code is passed on.
  if (!response.ok) throw new Refusal(`Vercel refused ${method} ${path.split('?')[0]} (${response.status} ${answer.error?.code ?? ''})`);
  return answer as Answer;
}

async function main() {
  const google = await accessToken();
  const token = await onePassword('Vercel Personal Access Token', 'credential');
  const settings = () => vercel<{ envs: Setting[] }>(token, 'GET', `/v9/projects/${PROJECT.id}/env`).then(answer => answer.envs);
  const before = otherNames(await settings());

  const { apiKey, authDomain, projectId, appId } = TEST_SITE_FIREBASE_CONFIG;
  const variables = branchSettings([
    { key: 'JULIA_SITE', value: 'test' },
    { key: 'NEXT_PUBLIC_FIREBASE_API_KEY', value: apiKey },
    { key: 'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN', value: authDomain },
    { key: 'NEXT_PUBLIC_FIREBASE_PROJECT_ID', value: projectId },
    { key: 'NEXT_PUBLIC_FIREBASE_APP_ID', value: appId },
    { key: 'AXIOM_DATASET', value: AXIOM_DATASET },
    { key: 'AXIOM_TOKEN', value: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), secret: true },
    { key: 'GEMINI_API_KEY', value: await aiKeyValue(google), secret: true },
    { key: 'AI_READS_PER_DAY', value: READS_PER_DAY },
    { key: 'GEMINI_MODEL', value: MODEL },
  ]);
  const { failed } = await vercel<{ failed?: unknown[] }>(token, 'POST', `/v10/projects/${PROJECT.id}/env?upsert=true`, variables);
  if (failed?.length) throw new Refusal(`Vercel did not take ${failed.length} of the settings`);

  const now = await settings();
  const after = otherNames(now);
  if (before.join('\n') !== after.join('\n')) throw new Refusal(`settings outside the branch changed: before ${before.join('; ')}; after ${after.join('; ')}`);
  const there = new Set(now.filter(one => one.gitBranch === TEST_SITE_BRANCH).map(one => one.key));
  const missing = variables.filter(one => !there.has(one.key)).map(one => one.key);
  if (missing.length) throw new Refusal(`not on the branch after writing: ${missing.join(' ')}`);
  console.log(`on ${TEST_SITE_BRANCH} only: ${[...there].sort().join(' ')}`);
  console.log(`everything else, unchanged: ${after.join('; ')}`);

  const domains = () => vercel<{ domains: { name: string; gitBranch?: string | null }[] }>(token, 'GET', `/v9/projects/${PROJECT.id}/domains`).then(answer => answer.domains);
  let domain = (await domains()).find(one => one.name === TEST_SITE_ADDRESS);
  if (!domain) {
    await vercel(token, 'POST', `/v10/projects/${PROJECT.id}/domains`, { name: TEST_SITE_ADDRESS, gitBranch: TEST_SITE_BRANCH });
    domain = (await domains()).find(one => one.name === TEST_SITE_ADDRESS);
  }
  if (domain?.gitBranch !== TEST_SITE_BRANCH) throw new Refusal(`${TEST_SITE_ADDRESS} is not tied to ${TEST_SITE_BRANCH}`);
  console.log(`address: https://${TEST_SITE_ADDRESS} follows ${TEST_SITE_BRANCH}`);
  console.log(`sign-in from ${TEST_SITE_ADDRESS}: ${await ensureAuthorisedDomain({ id: projectId }, google, TEST_SITE_ADDRESS)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(async thrown => {
    console.error(safeMessage(thrown));
    await reportFailure('test-site-setup');
    process.exitCode = 1;
  });
}
