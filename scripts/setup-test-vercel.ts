// Makes the test site's Vercel project (JUL-511), connects the repository to it and publishes the
// `julia-test` branch by a deploy hook, in one run after one login that the account's owner approves
// in a browser. No key passes through anybody. The login sees the whole account, the real Julia
// too, so it does not stay: it is logged out when the run succeeds, and otherwise by a cleanup that
// runs 110 minutes after the login is asked for, or as soon as the server starts again. Until then
// it is there only to fix this script and run it again.
//
//   node scripts/setup-test-vercel.ts --login     arm the cleanup, then log in (prints the link; 15 minutes)
//   node scripts/setup-test-vercel.ts             set up, publish, check, log out
//   node scripts/setup-test-vercel.ts --logout    give up: disconnect the repository and log out
//
// The `julia-test` branch has to be on GitHub already, and a run adds an empty commit to it, to show
// that a plain push deploys nothing. If any step after connecting the repository fails, or the
// logout at the end cannot be confirmed, the repository is disconnected at once, so that pushes to other branches cannot use up
// Vercel's 100 deployments a day. A rerun updates what is there. Later publishing is
// scripts/publish-test-site.ts, which needs no login. Exit 0: done. 1: a step failed, and
// `pnpm observe` shows it as stage=test-site-setup.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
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
const UNIT = 'julia-test-vercel-logout';

type Variable = { key: string; value: string; secret?: boolean };
type Project = {
  id: string; name: string; previewDeploymentsDisabled?: boolean;
  link?: { productionBranch?: string; deployHooks?: { name: string; ref: string; url: string }[] };
};
type Deployment = {
  uid: string; state?: string; target?: string | null;
  meta?: { githubCommitRef?: string; githubCommitSha?: string; deployHookId?: string };
};

/** The test project's production settings, in the body Vercel takes. */
export function environment(variables: Variable[]) {
  return variables.map(({ key, value, secret }) => ({ key, value, type: secret ? 'sensitive' : 'plain', target: ['production'] }));
}

/** Runs the Vercel CLI on the kept login and on nothing else. A secret goes in `input`, never in `args`. */
export function vercel(args: string[], input?: string): string {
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

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
/** Matches any command still working on that login folder, for `pkill -f`. */
const usingFolder = (folder: string, command = '') => `${command}--global-config ${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`;

export type Cleanup = { vercelPath: string; folder: string; units: string; unit: string; script: string; limit?: string };
const CLEANUP = (vercelPath: string): Cleanup => ({
  vercelPath, folder: LOGIN_FOLDER, unit: UNIT, units: join(homedir(), '.config/systemd/user'),
  script: join(dirname(LOGIN_FOLDER), 'vercel-test-site-cleanup.sh'),
});

/**
 * What the cleanup runs: stop anything using the login, disconnect, log out, delete. Each command is
 * cut off, so a stalled one cannot keep the login. It is a shell file of its own so that it does not
 * depend on this checkout still being there, and it removes itself and its units when it is done.
 */
export function cleanupScript({ vercelPath, folder, units, unit, script, limit = '60s' }: Cleanup): string {
  const bounded = (args: string) => `timeout -k 5s ${limit} ${quoted(vercelPath)} ${args} --non-interactive --global-config ${quoted(folder)}`;
  const stop = `pkill -KILL -f -- ${quoted(usingFolder(folder))}`;
  return [
    '#!/bin/sh',
    `PATH=${quoted(process.env.PATH ?? '')}; export PATH`,
    stop,
    bounded(`git disconnect --project ${TEST_PROJECT} --scope ${REAL.teamId} --yes`),
    bounded('logout'),
    stop,
    `rm -rf -- ${quoted(folder)}`,
    `systemctl --user stop ${unit}.timer`,
    `systemctl --user disable ${unit}.service`,
    `rm -f -- ${quoted(join(units, `${unit}.service`))} ${quoted(join(units, `${unit}.timer`))} ${quoted(script)}`,
    'systemctl --user daemon-reload',
    'exit 0',
    '',
  ].join('\n');
}

/**
 * Arms the cleanup before there is anything to clean: a timer for `after`, and a service that the
 * server's next start runs at once, since a timer's wait does not live through a restart.
 */
export function armCleanup(cleanup: Cleanup, after = '110min'): void {
  const { units, unit, script } = cleanup;
  mkdirSync(units, { recursive: true });
  mkdirSync(dirname(script), { recursive: true, mode: 0o700 });
  writeFileSync(script, cleanupScript(cleanup), { mode: 0o700 });
  writeFileSync(join(units, `${unit}.service`), [
    '[Unit]', 'Description=Logs out the test site\'s Vercel login (JUL-511)',
    '[Service]', 'Type=oneshot', `ExecStart=/bin/sh "${script}"`,
    '[Install]', 'WantedBy=default.target', '',
  ].join('\n'));
  writeFileSync(join(units, `${unit}.timer`), [
    '[Unit]', 'Description=Logs out the test site\'s Vercel login in time (JUL-511)',
    '[Timer]', `OnActiveSec=${after}`, 'AccuracySec=1s', '',
  ].join('\n'));
  for (const args of [['daemon-reload'], ['enable', `${unit}.service`], ['restart', `${unit}.timer`]]) {
    execFileSync('systemctl', ['--user', ...args], { stdio: 'pipe' });
  }
  if (!cleanupArmed(unit)) throw new Refusal('the cleanup is not armed, so nobody was asked to log in');
}

const systemctl = (...args: string[]) => spawnSync('systemctl', ['--user', ...args], { stdio: 'ignore' }).status === 0;
/** Both halves: the timer for the deadline, and the service for a restart. */
const cleanupArmed = (unit = UNIT) => systemctl('is-active', '--quiet', `${unit}.timer`) && systemctl('is-enabled', '--quiet', `${unit}.service`);

function disarmCleanup(): void {
  const { units, unit, script } = CLEANUP('');
  systemctl('stop', `${unit}.timer`);
  systemctl('disable', `${unit}.service`);
  for (const file of [join(units, `${unit}.service`), join(units, `${unit}.timer`), script]) rmSync(file, { force: true });
  systemctl('daemon-reload');
}

function login(): void {
  // An earlier login is ended first, so that a new deadline never keeps an old one longer.
  if (existsSync(LOGIN_FOLDER)) logout();
  // Without this the server would not start the cleanup after a restart until somebody signed in.
  const linger = execFileSync('loginctl', ['show-user', userInfo().username, '--property=Linger'], { encoding: 'utf8' });
  if (linger.trim() !== 'Linger=yes') throw new Refusal('this user\'s services do not start at boot (loginctl enable-linger), so nobody was asked to log in');
  const vercelPath = execFileSync('which', ['vercel'], { encoding: 'utf8' }).trim();
  armCleanup(CLEANUP(vercelPath));
  mkdirSync(LOGIN_FOLDER, { recursive: true, mode: 0o700 });
  console.log('the cleanup is armed: 110 minutes from now, or at the next server start');
  const env = { ...process.env };
  delete env.VERCEL_TOKEN;
  // Cut off long before the cleanup is due, the whole process group, so no login is written after it.
  const done = spawnSync('timeout', ['-k', '10s', '15m', 'vercel', 'login', '--global-config', LOGIN_FOLDER], { stdio: ['ignore', 'inherit', 'inherit'], env });
  if (!cleanupArmed()) {
    logout();
    throw new Refusal('the cleanup ran while the login was open, so the login was ended');
  }
  if (done.status !== 0) throw new Refusal('the login did not finish');
}

let disconnected = false;
/** Takes the repository off the test project, so that no push can use up deployments. */
function disconnect(): void {
  if (disconnected) return;
  disconnected = succeeds(['git', 'disconnect', '--project', TEST_PROJECT, ...inTeam, '--yes']);
  console.log(disconnected
    ? 'the repository is disconnected from the test project'
    : `COULD NOT DISCONNECT THE REPOSITORY: disconnect it from ${TEST_PROJECT} on vercel.com`);
}

/** Logs out, checks that the CLI no longer knows anybody there, and deletes the folder. */
export function logout(): void {
  spawnSync('pkill', ['-KILL', '-f', '--', usingFolder(LOGIN_FOLDER, 'login ')]);
  const gone = succeeds(['logout']) && !succeeds(['whoami']);
  // Unconfirmed is a failed setup: disconnect while there may still be a login that can.
  if (!gone) disconnect();
  rmSync(LOGIN_FOLDER, { recursive: true, force: true });
  disarmCleanup();
  if (!gone) throw new Refusal(`the login folder is deleted, but the logout could not be confirmed: end the session at vercel.com/account/tokens`);
  console.log('logged out: `vercel whoami` fails there, and the login folder is deleted');
}

/**
 * Connects the repository and runs everything that needs it connected. Whatever fails from here
 * on, the logout at the end included, the repository is disconnected again.
 */
export async function whileConnected(work: () => Promise<void>): Promise<void> {
  disconnected = false;
  const interrupted = () => { disconnect(); process.exit(1); };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const signal of signals) process.once(signal, interrupted);
  try {
    vercel(['git', 'connect', REPOSITORY, '--project', TEST_PROJECT, ...inTeam, '--yes']);
    await work();
  } catch (thrown) {
    disconnect();
    rmSync(HOOK_FILE, { force: true });
    throw thrown;
  } finally {
    for (const signal of signals) process.removeListener(signal, interrupted);
  }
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

/** The id Vercel marks a hook's deployments with: the last part of the hook's address. */
export const hookId = (url: string) => new URL(url).pathname.split('/').at(-1)!;

/** The one new deployment the hook made, if it is there yet. One that anything else made is refused. */
export function hookDeployment(known: Set<string>, listed: Deployment[], id: string): Deployment | undefined {
  const made = listed.filter(one => !known.has(one.uid));
  if (made.some(one => one.meta?.deployHookId !== id)) throw new Refusal('a deployment that the deploy hook did not make appeared');
  return made[0];
}

/** Whether what `/api/health` answered says it is that commit. */
export function servesCommit(health: string, sha: string): boolean {
  try {
    return JSON.parse(health).commit === sha;
  } catch {
    return false;
  }
}

/** Adds an empty commit to the release line by a plain push, which must deploy nothing. */
async function plainPush(id: string): Promise<string> {
  const known = new Set(deployments(id).map(one => one.uid));
  const commit = git('commit-tree', `origin/${BRANCH}^{tree}`, '-p', `origin/${BRANCH}`, '-m', 'test site: a plain push deploys nothing');
  git('push', 'origin', `${commit}:refs/heads/${BRANCH}`);
  await wait(90_000);
  const made = deployments(id).filter(one => !known.has(one.uid)).length;
  console.log(`a plain push to ${BRANCH} made ${made} deployment(s) in ${TEST_PROJECT}`);
  if (made !== 0) throw new Refusal('a plain push to julia-test is not shown to deploy nothing');
  return commit;
}

/** Calls the hook and waits until Vercel has built the commit as the test site's production. */
async function publishByHook(id: string, sha: string, url: string) {
  const known = new Set(deployments(id).map(one => one.uid));
  await callHook();
  for (let tries = 0; tries < 60; tries += 1) {
    await wait(10_000);
    const made = hookDeployment(known, deployments(id), hookId(url));
    if (made?.state === 'ERROR' || made?.state === 'CANCELED') throw new Refusal(`the hook's deployment ended ${made.state}`);
    if (made?.state !== 'READY') continue;
    if (made.target !== 'production' || made.meta?.githubCommitSha !== sha) throw new Refusal('the hook did not build the julia-test commit as production');
    console.log(`the deploy hook built ${sha.slice(0, 8)} as the test site's production`);
    return;
  }
  throw new Refusal('the deploy hook made no finished deployment in ten minutes');
}

/** Waits until the fixed address answers with that commit: it moves a little after the build. */
async function serves(domain: string, sha: string) {
  for (let tries = 0; tries < 12; tries += 1) {
    const health = await fetch(`https://${domain}/api/health`, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (health?.ok && servesCommit(await health.text(), sha)) return console.log(`https://${domain}/api/health serves ${sha.slice(0, 8)}`);
    await wait(10_000);
  }
  throw new Refusal('the fixed address does not serve the published commit');
}

async function setUp() {
  if (!cleanupArmed() || !succeeds(['whoami'])) throw new Refusal('log in first: node scripts/setup-test-vercel.ts --login');
  // Everything that can fail without Vercel fails before anything is made there.
  git('fetch', '--quiet', 'origin', BRANCH);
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
  call('PATCH', `/v9/projects/${id}`, { previewDeploymentsDisabled: true, autoExposeSystemEnvs: true, gitProviderOptions: { createDeployments: 'enabled' } });
  call('POST', `/v10/projects/${id}/env?upsert=true`, variables);
  console.log(`settings: ${variables.map(one => one.key).join(' ')}`);

  await whileConnected(async () => {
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
    const sha = await plainPush(id);
    await publishByHook(id, sha, url);

    const domains = call<{ domains: { name: string }[] }>('GET', `/v9/projects/${id}/domains`).domains;
    const domain = domains.find(one => one.name.endsWith('.vercel.app'))?.name;
    if (!domain) throw new Refusal('the project has no vercel.app address');
    console.log(`sign-in from ${domain}: ${await ensureAuthorisedDomain({ id: projectId }, token, domain)}`);
    await serves(domain, sha);
    // It never reads the login: what counts is the stored token and GitHub's records.
    console.log(execFileSync('node', [join(ROOT, 'scripts/vercel-cap.ts')], { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    logout();
  });
}

async function main() {
  const { values } = parseArgs({ options: { login: { type: 'boolean' }, logout: { type: 'boolean' } } });
  if (values.login) return login();
  if (values.logout) {
    disconnect();
    return logout();
  }
  await setUp();
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(async thrown => {
    console.error(safeMessage(thrown));
    if (existsSync(LOGIN_FOLDER)) console.error(`the login is still there to fix this and run it again; the cleanup logs it out (node scripts/setup-test-vercel.ts --logout does it now)`);
    await reportFailure('test-site-setup');
    process.exitCode = 1;
  });
}
