// Makes the test site's Vercel project (JUL-511), connects the repository to it and publishes the
// `julia-test` branch by a deploy hook, in one run after one login that the account's owner approves
// in a browser. No key passes through anybody. The login sees the whole account, the real Julia
// too, so it does not stay: it is logged out when the run succeeds, and by a timer within two hours
// of its start whatever happens. Until then it is there only to fix this script and run it again.
//
//   node scripts/setup-test-vercel.ts --login     set the timer, then log in (prints the link)
//   node scripts/setup-test-vercel.ts             set up, publish, check, log out
//   node scripts/setup-test-vercel.ts --logout    give up: disconnect the repository and log out
//
// The `julia-test` branch has to be on GitHub already. If the hook does not build, or a push to a
// preview branch builds anything in the test project, or any step after connecting the repository
// fails, the repository is disconnected at once, so that pushes to other branches cannot use up
// Vercel's 100 deployments a day. A rerun updates what is there. Later publishing is
// scripts/publish-test-site.ts, which needs no login. Exit 0: done. 1: a step failed, and
// `pnpm observe` shows it as stage=test-site-setup.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import { PROJECT as REAL } from './live-check-plan.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { aiKeyValue } from './provision-test-site.ts';
import { ensureAuthorisedDomain } from './provision-firebase.mjs';
import { callHook, HOOK_FILE, reportFailure } from './publish-test-site.ts';
import { commandRefusal, Refusal, safeMessage } from './safe-error.ts';

export const TEST_PROJECT = 'julia-next-test';
const BRANCH = 'julia-test';
const REPOSITORY = 'https://github.com/toddwyder/julia-next.git';
// Google's free allowance for the current Flash model in the test project: 20 requests a day.
const READS_PER_DAY = '20';
const ROOT = join(import.meta.dirname, '..');
export const LOGIN_FOLDER = join(homedir(), '.local/state/julia-secrets/vercel-test-site');
const TIMER = 'julia-test-vercel-logout';

type Variable = { key: string; value: string; secret?: boolean };
type Project = {
  id: string; name: string; previewDeploymentsDisabled?: boolean;
  link?: { productionBranch?: string; deployHooks?: { name: string; ref: string; url: string }[] };
};
type Deployment = { uid: string; state?: string; target?: string | null; meta?: { githubCommitRef?: string; githubCommitSha?: string } };

/** The test project's production settings, in the body Vercel takes. */
export function environment(variables: Variable[]) {
  return variables.map(({ key, value, secret }) => ({ key, value, type: secret ? 'sensitive' : 'plain', target: ['production'] }));
}

/** Runs the Vercel CLI on the kept login and on nothing else. A secret goes in `input`, never in `args`. */
function vercel(args: string[], input?: string): string {
  const env = { ...process.env };
  delete env.VERCEL_TOKEN;
  try {
    return execFileSync('vercel', [...args, '--global-config', LOGIN_FOLDER, '--non-interactive'], {
      input, env, encoding: 'utf8', timeout: 120_000, maxBuffer: 20_000_000, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (thrown) {
    throw commandRefusal('vercel', args, thrown);
  }
}
const succeeds = (args: string[]) => {
  try {
    vercel(args);
    return true;
  } catch {
    return false;
  }
};
const inTeam = ['--scope', REAL.teamId];

/**
 * What the timer runs if nothing stopped it: disconnect, log out, delete. It is a shell line of its
 * own so that it does not depend on this checkout still being there.
 */
export function timedLogout(vercelPath: string, after: string, folder = LOGIN_FOLDER, unit = TIMER): string[] {
  const script = '"$0" git disconnect --project "$2" --scope "$3" --yes --non-interactive --global-config "$1"; '
    + '"$0" logout --non-interactive --global-config "$1"; rm -rf -- "$1"';
  return ['--user', '--collect', `--unit=${unit}`, `--on-active=${after}`, '--timer-property=AccuracySec=1s',
    `--setenv=PATH=${process.env.PATH}`, '/bin/sh', '-c', script, vercelPath, folder, TEST_PROJECT, REAL.teamId];
}

const stopTimer = () => spawnSync('systemctl', ['--user', 'stop', `${TIMER}.timer`], { stdio: 'ignore' });
const timerRuns = () => spawnSync('systemctl', ['--user', 'is-active', '--quiet', `${TIMER}.timer`]).status === 0;

function login(): void {
  stopTimer();
  mkdirSync(LOGIN_FOLDER, { recursive: true, mode: 0o700 });
  const vercelPath = execFileSync('which', ['vercel'], { encoding: 'utf8' }).trim();
  execFileSync('systemd-run', timedLogout(vercelPath, '110min'), { stdio: 'pipe' });
  if (!timerRuns()) throw new Refusal('the logout timer is not running, so nobody was asked to log in');
  console.log('the logout timer is set for 110 minutes from now');
  const env = { ...process.env };
  delete env.VERCEL_TOKEN;
  if (spawnSync('vercel', ['login', '--global-config', LOGIN_FOLDER], { stdio: 'inherit', env }).status !== 0) throw new Refusal('the login did not finish');
}

/** Logs out, checks that the CLI no longer knows anybody there, and deletes the folder. */
function logout(): void {
  const out = succeeds(['logout']);
  const gone = out && !succeeds(['whoami']);
  rmSync(LOGIN_FOLDER, { recursive: true, force: true });
  stopTimer();
  if (!gone) throw new Refusal(`the login folder is deleted, but the logout could not be confirmed: end the session at vercel.com/account/tokens`);
  console.log('logged out: `vercel whoami` fails there, and the login folder is deleted');
}

const call = <Answer>(method: string, path: string, body?: unknown): Answer => JSON.parse(vercel(
  ['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${REAL.teamId}`, '-X', method, '--raw', ...(body === undefined ? [] : ['--input', '-'])],
  body === undefined ? undefined : JSON.stringify(body),
) || '{}');

function testProject(): Project {
  const { projects } = call<{ projects: Project[] }>('GET', '/v9/projects?limit=100');
  const found = projects.find(one => one.name === TEST_PROJECT) ?? call<Project>('POST', '/v11/projects', { name: TEST_PROJECT, framework: 'nextjs' });
  if (!found.id || found.id === REAL.id) throw new Refusal('that is not a project of its own; nothing was changed');
  return found;
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const read = (id: string) => call<Project>('GET', `/v9/projects/${id}`);
const deployments = (id: string) => call<{ deployments: Deployment[] }>('GET', `/v6/deployments?projectId=${id}&limit=20`).deployments;
const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Pushes a new commit to a preview branch: the test project must build nothing, the real one must. */
async function probe(id: string) {
  const branch = `preview/jul-511-probe-${Date.now()}`;
  // A commit of its own: a commit already on GitHub builds nothing, which would prove nothing.
  const commit = git('commit-tree', `origin/${BRANCH}^{tree}`, '-p', `origin/${BRANCH}`, '-m', 'probe');
  git('push', 'origin', `${commit}:refs/heads/${branch}`);
  try {
    await wait(90_000);
    const made = (project: string) => deployments(project).filter(one => one.meta?.githubCommitRef === branch).length;
    const [test, real] = [made(id), made(REAL.id)];
    console.log(`a push to a preview branch made ${test} deployment(s) in ${TEST_PROJECT} and ${real} in ${REAL.name}`);
    // The real Julia building it shows that the push was one Vercel acts on.
    if (test !== 0 || real === 0) throw new Refusal('a preview push is not shown to leave the test project alone');
  } finally {
    git('push', 'origin', '--delete', branch);
  }
}

/** Calls the hook and waits until Vercel has built the branch as the test site's production. */
async function publishByHook(id: string, sha: string) {
  const known = new Set(deployments(id).map(one => one.uid));
  await callHook();
  for (let tries = 0; tries < 60; tries += 1) {
    await wait(10_000);
    const made = deployments(id).find(one => !known.has(one.uid));
    if (made?.state === 'ERROR' || made?.state === 'CANCELED') throw new Refusal(`the hook's deployment ended ${made.state}`);
    if (made?.state !== 'READY') continue;
    if (made.target !== 'production' || made.meta?.githubCommitSha !== sha) throw new Refusal('the hook did not build the julia-test commit as production');
    console.log(`the deploy hook built ${sha.slice(0, 8)} as the test site's production`);
    return;
  }
  throw new Refusal('the deploy hook made no finished deployment in ten minutes');
}

async function setUp() {
  if (!timerRuns() || !succeeds(['whoami'])) throw new Refusal('log in first: node scripts/setup-test-vercel.ts --login');
  // Everything that can fail without Vercel fails before anything is made there.
  git('fetch', '--quiet', 'origin', BRANCH);
  const sha = git('rev-parse', `origin/${BRANCH}`);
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

  const { id } = testProject();
  console.log(`project: ${TEST_PROJECT} ${id}`);
  // Before the repository is connected, so that no push can build before these are in place.
  call('PATCH', `/v9/projects/${id}`, { previewDeploymentsDisabled: true, gitProviderOptions: { createDeployments: 'enabled' } });
  call('POST', `/v10/projects/${id}/env?upsert=true`, variables);
  console.log(`settings: ${variables.map(one => one.key).join(' ')}`);

  const disconnect = () => console.log(succeeds(['git', 'disconnect', '--project', TEST_PROJECT, ...inTeam, '--yes'])
    ? 'the repository is disconnected from the test project'
    : `COULD NOT DISCONNECT THE REPOSITORY: disconnect it from ${TEST_PROJECT} on vercel.com`);
  const interrupted = () => { disconnect(); process.exit(1); };
  process.once('SIGINT', interrupted).once('SIGTERM', interrupted);
  try {
    vercel(['git', 'connect', REPOSITORY, '--project', TEST_PROJECT, ...inTeam, '--yes']);
    vercel(['project', 'update', TEST_PROJECT, '--git-branch', BRANCH, '--github-deployment-events', ...inTeam]);
    const connected = read(id);
    if (connected.link?.productionBranch !== BRANCH || connected.previewDeploymentsDisabled !== true) {
      throw new Refusal('Vercel did not keep the production branch or did not turn preview deployments off');
    }
    await probe(id);

    const hook = () => read(id).link?.deployHooks?.find(one => one.ref === BRANCH)?.url;
    if (!hook()) vercel(['deploy-hooks', 'create', BRANCH, '--git-branch', BRANCH, '--project', TEST_PROJECT, ...inTeam]);
    const url = hook();
    if (!url) throw new Refusal('the deploy hook was made but its address could not be read');
    mkdirSync(dirname(HOOK_FILE), { recursive: true, mode: 0o700 });
    writeFileSync(HOOK_FILE, `${url}\n`, { mode: 0o600 });
    chmodSync(HOOK_FILE, 0o600);
    await publishByHook(id, sha);

    const domains = call<{ domains: { name: string }[] }>('GET', `/v9/projects/${id}/domains`).domains;
    const domain = domains.find(one => one.name.endsWith('.vercel.app'))?.name;
    if (!domain) throw new Refusal('the project has no vercel.app address');
    console.log(`sign-in from ${domain}: ${await ensureAuthorisedDomain({ id: projectId }, token, domain)}`);
    const health = await fetch(`https://${domain}/api/health`, { signal: AbortSignal.timeout(30_000) });
    console.log(`https://${domain}/api/health -> ${health.status} ${await health.text()}`);
    if (!health.ok) throw new Refusal('the test site does not answer');
  } catch (thrown) {
    disconnect();
    if (existsSync(HOOK_FILE)) rmSync(HOOK_FILE);
    throw thrown;
  }
  process.removeListener('SIGINT', interrupted).removeListener('SIGTERM', interrupted);

  logout();
  // Without the login: what counts now is the stored token and GitHub's records.
  console.log(execFileSync('node', [join(ROOT, 'scripts/vercel-cap.ts')], { encoding: 'utf8' }).trim());
}

async function main() {
  const { values } = parseArgs({ options: { login: { type: 'boolean' }, logout: { type: 'boolean' } } });
  if (values.login) return login();
  if (values.logout) {
    succeeds(['git', 'disconnect', '--project', TEST_PROJECT, ...inTeam, '--yes']);
    return logout();
  }
  await setUp();
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(async thrown => {
    console.error(safeMessage(thrown));
    if (existsSync(LOGIN_FOLDER)) console.error(`the login is still there to fix this and run it again; the timer logs it out (node scripts/setup-test-vercel.ts --logout does it now)`);
    await reportFailure('test-site-setup');
    process.exitCode = 1;
  });
}
