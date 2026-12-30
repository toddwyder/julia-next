// Makes the test site's Vercel project (JUL-511), connects the repository to it and publishes the
// `julia-test` branch by a deploy hook, in one sitting after one login that the account's owner
// approves in a browser. No key passes through anybody. The login sees the whole account, the real
// Julia too, so it does not stay. scripts/test-site-login.ts is the one operation that ends it, and
// the times below all count from the sitting's one start: the login has 15 minutes, setup stops
// writing at 85, a cleanup that could not finish is tried again from 90, and at 110 the login is
// deleted. A restart empties it, and the next start reports anything still owed.
//
//   node scripts/setup-test-vercel.ts --login         arm the cleanup, then log in (prints the link)
//   node scripts/setup-test-vercel.ts                 set up, publish, check, log out
//   node scripts/setup-test-vercel.ts --logout        give up: disconnect the repository if owed, log out
//   node scripts/setup-test-vercel.ts --disconnected  after disconnecting it on vercel.com by hand
//
// The `julia-test` branch has to be on GitHub already, and a run adds an empty commit to it, to show
// that a plain push deploys nothing. A setup that fails ends the sitting: it disconnects the
// repository and logs out. A disconnect that fails keeps the login until it can be tried again.
// A rerun updates what is there. Later publishing is scripts/publish-test-site.ts, which needs no
// login. `pnpm vercel-cap` afterwards shows that both projects are counted. Exit 0: done. 1: a step
// failed, and `pnpm observe` shows it as stage=test-site-setup or test-site-cleanup.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { accessToken } from './firebase-session.mjs';
import { PROJECT as REAL } from './live-check-plan.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { servesDirectly } from './fixed-address.ts';
import { onePassword } from './observe-read.ts';
import { aiKeyValue } from './provision-test-site.ts';
import { ensureAuthorisedDomain } from './provision-firebase.mjs';
import { callHook, HOOK_FILE, reportFailure } from './publish-test-site.ts';
import { commandRefusal, Refusal, safeMessage } from './safe-error.ts';
import { armCleanup, cleanup, command, forget, readSession, saveSession } from './test-site-login.ts';
import type { Session } from './test-site-login.ts';

export const TEST_PROJECT = 'julia-next-test';
const BRANCH = 'julia-test';
const REPOSITORY = 'https://github.com/toddwyder/julia-next.git';
// Google's free allowance for the current Flash model in the test project: 20 requests a day.
const READS_PER_DAY = '20';
const ROOT = join(import.meta.dirname, '..');
const STATE = join(homedir(), '.local/state/julia-secrets');
const RECORD = join(STATE, 'test-site-session.json');
// The exact address the owner is given, kept so that a rerun cannot move to another one.
const ADDRESS_FILE = join(STATE, 'test-site-address');
const MINUTE = 60_000;

/** A new sitting's record, with every time counted from now. */
export function newSitting(vercelPath: string, now = Date.now()): Session {
  const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${userInfo().uid}`;
  return {
    name: 'julia-test-vercel', vercel: vercelPath, project: TEST_PROJECT, teamId: REAL.teamId,
    folder: join(runtime, 'julia-test-vercel-login'), record: RECORD, script: join(STATE, 'test-site-cleanup.mts'),
    units: join(homedir(), '.config/systemd/user'), hookFile: HOOK_FILE,
    loginBy: now + 15 * MINUTE, setupBy: now + 85 * MINUTE, cleanupBy: now + 110 * MINUTE,
    retries: [90, 95, 100, 104].map(minutes => now + minutes * MINUTE),
    limit: 30, grace: 5, disconnectDue: false, closing: false, unresolved: false,
    axiom: { dataset: AXIOM_DATASET },
  };
}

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

/** The sitting's record, if setup may still write with it. */
function open(record = RECORD): Session {
  const session = readSession(record);
  if (!session || session.closing || !existsSync(session.folder)) throw new Refusal('there is no login to set up with: node scripts/setup-test-vercel.ts --login');
  if (Date.now() >= session.setupBy) throw new Refusal('this sitting is too old to set anything up: node scripts/setup-test-vercel.ts --logout');
  return session;
}

/** Runs the Vercel CLI for setup. A secret goes in `input`, never in `args`. */
export function vercel(args: string[], input?: string, record = RECORD): string {
  const session = open(record);
  const seconds = Math.max(1, Math.min(60, Math.floor((session.setupBy - Date.now()) / 1000)));
  const done = command(session, args, { seconds, input });
  // Neither the arguments' values nor the CLI's words: only the command and the numbers.
  if (done.status !== 0) throw commandRefusal('vercel', args, done);
  return done.stdout;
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

/** The seconds a login may run so that it, its stop and its removal are all over by `loginBy`. */
export function loginSeconds({ loginBy, grace }: Session, now = Date.now()): number {
  const seconds = Math.floor((loginBy - now) / 1000) - 2 * grace - 1;
  if (seconds < 1) throw new Refusal('this sitting\'s 15 minutes to log in are over: node scripts/setup-test-vercel.ts --logout');
  return seconds;
}

async function login(): Promise<void> {
  const kept = readSession(RECORD);
  if (kept?.unresolved || kept?.disconnectDue) throw new Refusal(`an earlier sitting still owes a disconnect of ${TEST_PROJECT}: run --logout, or disconnect it on vercel.com and run --disconnected`);
  // A retry keeps the sitting's first start, so it never lasts longer.
  if (kept) loginSeconds(kept);
  // Without this the server would not start the cleanup after a restart until somebody signed in.
  const linger = execFileSync('loginctl', ['show-user', userInfo().username, '--property=Linger'], { encoding: 'utf8' });
  if (linger.trim() !== 'Linger=yes') throw new Refusal('this user\'s services do not start at boot (loginctl enable-linger), so nobody was asked to log in');
  const session = kept ?? newSitting(execFileSync('which', ['vercel'], { encoding: 'utf8' }).trim());
  session.closing = false;
  if (!armCleanup(session)) throw new Refusal('the cleanup is not armed, so nobody was asked to log in');
  mkdirSync(session.folder, { recursive: true, mode: 0o700 });
  console.log('the cleanup is armed; approve the link within 15 minutes');
  if (command(session, ['login'], { seconds: loginSeconds(session), show: true }).status !== 0) {
    throw new Refusal('the login did not finish in time, and nothing of it is kept: if the link was approved, end that session at vercel.com/account/tokens');
  }
}

/**
 * Connects the repository and runs what needs it connected. The record owes a disconnect from before
 * the connect is asked for until the work is accepted, and then the sitting ends, however it went.
 */
export async function whileConnected(work: () => Promise<void>, record = RECORD): Promise<void> {
  const owe = (due: boolean) => saveSession({ ...open(record), disconnectDue: due });
  const interrupted = () => { void cleanup(record).finally(() => process.exit(1)); };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const signal of signals) process.once(signal, interrupted);
  try {
    owe(true);
    vercel(['git', 'connect', REPOSITORY, '--project', TEST_PROJECT, ...inTeam, '--yes'], undefined, record);
    await work();
    owe(false);
  } catch (thrown) {
    await cleanup(record);
    throw thrown;
  } finally {
    for (const signal of signals) process.removeListener(signal, interrupted);
  }
  if (await cleanup(record) !== 'done') throw new Refusal('setup was accepted, but the login could not be ended: see pnpm observe');
  console.log('logged out, and the login is deleted');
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

/** The id Vercel marks a hook's deployments with: the last part of the hook's address. */
export const hookId = (url: string) => new URL(url).pathname.split('/').at(-1)!;

/** The one new deployment the hook made, if it is there yet. One that anything else made is refused. */
export function hookDeployment(known: Set<string>, listed: Deployment[], id: string): Deployment | undefined {
  const made = listed.filter(one => !known.has(one.uid));
  if (made.some(one => one.meta?.deployHookId !== id)) throw new Refusal('a deployment that the deploy hook did not make appeared');
  return made[0];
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

/** The one address for the test site, the same on every run. */
function address(names: string[]): string {
  const kept = existsSync(ADDRESS_FILE) ? readFileSync(ADDRESS_FILE, 'utf8').trim() : '';
  const wanted = kept || `${TEST_PROJECT}.vercel.app`;
  const found = names.find(name => name === wanted) ?? (kept ? undefined : names.find(name => name.endsWith('.vercel.app')));
  if (!found) throw new Refusal(kept ? `the project no longer has the address ${kept}` : 'the project has no vercel.app address');
  return found;
}

/** Waits until the fixed address serves the commit: it moves a little after the build. */
async function serves(domain: string, sha: string) {
  for (let tries = 0; tries < 12; tries += 1) {
    if (await servesDirectly(`https://${domain}`, sha)) {
      writeFileSync(ADDRESS_FILE, `${domain}\n`);
      return console.log(`https://${domain}/api/health serves ${sha.slice(0, 8)}`);
    }
    await wait(10_000);
  }
  throw new Refusal('the fixed address does not serve the published commit');
}

async function setUp() {
  if (!succeeds(['whoami'])) throw new Refusal('log in first: node scripts/setup-test-vercel.ts --login');
  // Everything that can fail without Vercel fails before anything is made there.
  git('fetch', '--quiet', 'origin', BRANCH);
  const token = await accessToken('provisioning');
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
    const domain = address(domains.map(one => one.name));
    console.log(`sign-in from ${domain}: ${await ensureAuthorisedDomain({ id: projectId }, token, domain)}`);
    await serves(domain, sha);
  });
}

async function main() {
  const { values } = parseArgs({ options: { login: { type: 'boolean' }, logout: { type: 'boolean' }, disconnected: { type: 'boolean' } } });
  if (values.login) return login();
  if (values.disconnected) {
    const session = readSession(RECORD);
    if (!session?.unresolved) throw new Refusal('nothing is waiting for a disconnect by hand');
    return forget(session);
  }
  if (values.logout) {
    const outcome = await cleanup(RECORD);
    console.log(`test site login: ${outcome}`);
    if (outcome !== 'done') process.exitCode = 1;
    return;
  }
  await setUp();
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(async thrown => {
    console.error(safeMessage(thrown));
    await reportFailure('test-site-setup');
    process.exitCode = 1;
  });
}
