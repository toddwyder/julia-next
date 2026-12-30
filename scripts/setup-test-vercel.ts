// Makes the test site's Vercel project (JUL-511) and publishes it for the first time, in one run
// after one login that the account's owner approves in a browser. No key passes through anybody.
//
//   vercel login --global-config ~/.local/state/julia-secrets/vercel-test-site
//   node scripts/setup-test-vercel.ts --ref <commit> --route deploy    publish from this server; keeps the login
//   node scripts/setup-test-vercel.ts --ref <commit> --route hook      connect the repository, publish by a
//                                                                      deploy hook, then log out
//   node scripts/setup-test-vercel.ts --publish <commit>               later publishing, with a kept login
//
// --route hook needs the `julia-test` branch on GitHub already. It logs out only if a push to a
// preview branch built nothing in the test project and the hook did build. Otherwise it fails and
// keeps the login, to disconnect the repository or publish from this server instead.
// A rerun updates what is there. Exit 0: done. 1: a step failed.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import { PROJECT as REAL } from './live-check-plan.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { aiKeyValue } from './provision-test-site.ts';
import { ensureAuthorisedDomain } from './provision-firebase.mjs';
import { LOGIN_FOLDER, loggedIn, vercel } from './vercel-login-session.ts';
import { scratchDir } from './scratch-dir.mjs';

export const TEST_PROJECT = 'julia-next-test';
const BRANCH = 'julia-test';
const REPOSITORY = 'https://github.com/toddwyder/julia-next.git';
// Google's free allowance for the current Flash model in the test project: 20 requests a day.
const READS_PER_DAY = '20';
const ROOT = join(import.meta.dirname, '..');

type Variable = { key: string; value: string; secret?: boolean };

/** The test project's production settings, in the body Vercel takes. */
export function environment(variables: Variable[]) {
  return variables.map(({ key, value, secret }) => ({ key, value, type: secret ? 'sensitive' : 'plain', target: ['production'] }));
}

const call = (method: string, path: string, body?: unknown) => JSON.parse(vercel(
  ['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${REAL.teamId}`, '-X', method, '--raw', ...(body === undefined ? [] : ['--input', '-'])],
  { input: body === undefined ? undefined : JSON.stringify(body) },
) || '{}');

function project(): { id: string } {
  const listed = call('GET', '/v9/projects?limit=100').projects as { id: string; name: string }[];
  const found = listed.find(one => one.name === TEST_PROJECT) ?? call('POST', '/v11/projects', { name: TEST_PROJECT, framework: 'nextjs' });
  if (!found.id || found.id === REAL.id) throw new Error('that is not a project of its own; nothing was changed');
  return found;
}

/** Vercel builds the commit; the checkout it is sent from is removed again. */
function publish(id: string, ref: string) {
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'julia-test-publish-'));
  const checkout = join(folder, 'julia');
  try {
    execFileSync('git', ['worktree', 'add', '--detach', checkout, ref], { cwd: ROOT, stdio: 'pipe' });
    vercel(['deploy', '--prod', '--yes'], { cwd: checkout, env: { VERCEL_ORG_ID: REAL.teamId, VERCEL_PROJECT_ID: id } });
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', checkout], { cwd: ROOT, stdio: 'pipe' });
    rmSync(folder, { recursive: true, force: true });
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const deployments = (id: string) => call('GET', `/v6/deployments?projectId=${id}&limit=20`).deployments as { uid: string; meta?: { githubCommitRef?: string } }[];

/** Whether the route held: no preview build in the test project, and the hook builds. */
async function connectWithHook(id: string): Promise<boolean> {
  vercel(['git', 'connect', REPOSITORY, '--project', id, '--yes']);
  vercel(['project', 'update', TEST_PROJECT, '--git-branch', BRANCH]);
  call('PATCH', `/v9/projects/${id}`, { previewDeploymentsDisabled: true });

  const probe = `preview/jul-511-probe-${Date.now()}`;
  // A commit of its own: a commit already on GitHub builds nothing, which would prove nothing.
  const commit = execFileSync('git', ['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'probe'], { cwd: ROOT, encoding: 'utf8' }).trim();
  execFileSync('git', ['push', 'origin', `${commit}:refs/heads/${probe}`], { cwd: ROOT, stdio: 'pipe' });
  let held: boolean;
  try {
    await wait(90_000);
    const made = (project: string) => deployments(project).filter(one => one.meta?.githubCommitRef === probe).length;
    const [built, real] = [made(id), made(REAL.id)];
    // The real Julia building it shows that the push was one Vercel acts on.
    held = built === 0 && real > 0;
    console.log(`a push to a preview branch made ${built} deployment(s) in ${TEST_PROJECT} and ${real} in ${REAL.name}`);
  } finally {
    execFileSync('git', ['push', 'origin', '--delete', probe], { cwd: ROOT, stdio: 'pipe' });
  }

  vercel(['deploy-hooks', 'create', BRANCH, '--git-branch', BRANCH, '--project', id]);
  const hooks = call('GET', `/v9/projects/${id}`).link?.deployHooks as { name: string; url: string }[] | undefined;
  const url = hooks?.find(one => one.name === BRANCH)?.url;
  if (!url) throw new Error('the deploy hook was made but its address could not be read');
  const file = join(LOGIN_FOLDER, '..', 'test-site-deploy-hook');
  writeFileSync(file, `${url}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  const before = deployments(id).length;
  if (!(await fetch(url, { method: 'POST' })).ok) throw new Error('the deploy hook refused');
  await wait(30_000);
  const hooked = deployments(id).length - before;
  console.log(`the deploy hook made ${hooked} deployment(s); its address is in ${file}`);
  return held && hooked > 0;
}

async function main() {
  const { values } = parseArgs({ options: { ref: { type: 'string' }, route: { type: 'string' }, publish: { type: 'string' } } });
  const setUp = values.publish === undefined;
  if (setUp && (!values.ref || !['deploy', 'hook'].includes(values.route ?? ''))) throw new Error('usage: --ref <commit> --route deploy|hook, or --publish <commit>');
  if (!loggedIn()) throw new Error(`log in first: vercel login --global-config ${LOGIN_FOLDER}`);
  const { id } = project();
  console.log(`project: ${TEST_PROJECT} ${id}`);
  if (!setUp) return publish(id, values.publish!);

  const token = await accessToken();
  const { apiKey, authDomain, projectId, appId } = TEST_SITE_FIREBASE_CONFIG;
  const variables = environment([
    { key: 'JULIA_SITE', value: 'test' },
    { key: 'NEXT_PUBLIC_FIREBASE_API_KEY', value: apiKey },
    { key: 'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN', value: authDomain },
    { key: 'NEXT_PUBLIC_FIREBASE_PROJECT_ID', value: projectId },
    { key: 'NEXT_PUBLIC_FIREBASE_APP_ID', value: appId },
    { key: 'AXIOM_DATASET', value: AXIOM_DATASET },
    { key: 'AXIOM_TOKEN', value: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), secret: true },
    { key: 'GEMINI_API_KEY', value: await aiKeyValue(token), secret: true },
    { key: 'AI_READS_PER_DAY', value: READS_PER_DAY },
  ]);
  call('POST', `/v10/projects/${id}/env?upsert=true`, variables);
  console.log(`settings: ${variables.map(one => one.key).join(' ')}`);

  publish(id, values.ref!);
  const domains = call('GET', `/v9/projects/${id}/domains`).domains as { name: string }[];
  const domain = domains.find(one => one.name.endsWith('.vercel.app'))?.name;
  if (!domain) throw new Error('the project has no vercel.app address');
  console.log(`sign-in from ${domain}: ${await ensureAuthorisedDomain({ id: projectId }, token, domain)}`);
  const health = await fetch(`https://${domain}/api/health`);
  console.log(`https://${domain}/api/health -> ${health.status} ${await health.text()}`);
  if (!health.ok) throw new Error('the test site does not answer');

  if (values.route === 'hook') {
    if (!await connectWithHook(id)) throw new Error(`THE HOOK ROUTE DOES NOT HOLD. The login is kept in ${LOGIN_FOLDER} until that is decided`);
    vercel(['logout']);
    console.log('logged out');
  } else {
    console.log(`the login stays in ${LOGIN_FOLDER}; \`pnpm vercel-cap\` counts both projects with it`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(thrown => {
    // A failed command's own first words only: its arguments and input are not repeated.
    console.error((thrown as Error & { stderr?: string }).stderr?.trim().split('\n').slice(-3).join('\n') || (thrown as Error).message);
    process.exitCode = 1;
  });
}
