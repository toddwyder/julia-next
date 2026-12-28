// `pnpm smoke` drives the live site after a merge, signed in as the test household
// (lib/test-household.ts): it empties that household, imports a recipe, keeps it, cooks it, and
// checks that the run's events reached Axiom tagged as tests.
//   JULIA_VERIFY_URL=https://julia-next-hazel.vercel.app pnpm smoke
//   pnpm smoke --setup     once, after the merge: makes the test account and its list
//
// It expects origin/main to be what the address serves; JULIA_SMOKE_COMMIT names another commit.
// The password is JULIA_TEST_PASSWORD, or the 1Password item "Julia Test Household".
//
// Exit 0: passed. 1: the live site failed a step, which is an incident. 2: could not run, which
// is not a pass. Each run's report is kept in ~/.local/state/julia-proof/smoke/. A failed step, a
// refusal and a usage error are also a line in smoke.jsonl there. A step that fails after sign-in
// is also sent to the site as `recipes smoke failed`; that it arrived is not verified (look with
// `pnpm observe --axiom --tests`). A failure before sign-in, in --setup, while closing the browser
// or while writing the report is told on this machine only.
//
// It refuses, before writing anything, a localhost address aimed at the real Firebase project,
// and a household that is not exactly the test household.
//
// Against a local server and emulators, set the emulator variables the app was started with
// (NEXT_PUBLIC_FIREBASE_EMULATOR=1 among them); the events are then not looked for.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from '../lib/firebase-project.ts';
// A recipe the local stand-in reader knows too, so a local run needs no AI.
import { SAMPLE_RECIPE } from '../lib/recipe-reading/stand-in.js';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { tracingProblem } from './proof-record.ts';
import { axiomReader, onePassword, secrets } from './observe-read.ts';

export const EXIT = { passed: 0, failed: 1, couldNotRun: 2 } as const;

/** `exit` overrides what its place in the run would give a failure. */
export type Step = { name: string; run(): Promise<string | void>; exit?: number };

/**
 * Runs the steps in order and stops at the first that throws. A step before `proving` could not
 * run; from there on it is the live site that failed.
 */
export async function runSteps(prepare: Step[], proving: Step[], say: (line: string) => void, failed: (step: string, exit: number, why: string) => Promise<void> = async () => {}): Promise<number> {
  for (const [steps, usual] of [[prepare, EXIT.couldNotRun], [proving, EXIT.failed]] as const) {
    for (const step of steps) {
      const exit = step.exit ?? usual;
      try {
        const seen = await step.run();
        say(`ok    ${step.name}${seen ? `: ${seen}` : ''}`);
      } catch (error) {
        const why = (error as Error).message.split('\n')[0];
        say(`${exit === EXIT.failed ? 'FAIL' : 'STOP'}  ${step.name}: ${why}`);
        say(exit === EXIT.failed ? `SMOKE FAILED at "${step.name}". The live site is not proven: treat it as an incident.` : `SMOKE COULD NOT RUN at "${step.name}". This is not a pass.`);
        await failed(step.name, exit, why);
        return exit;
      }
    }
  }
  say('SMOKE PASSED');
  return EXIT.passed;
}

const PROJECT = FIREBASE_WEB_CONFIG!.projectId;
const API_KEY = FIREBASE_WEB_CONFIG!.apiKey;
const AUTH = EMULATED ? `http://${EMULATOR.authHost}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
const FIRESTORE = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';
const DOCUMENTS = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`;

export const LIVE = 'https://julia-next-hazel.vercel.app';

const isLocal = (url: string) => /^(localhost|.*\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\])$/i.test(new URL(url).hostname);

/** An emulator is sent the password and the token over plain HTTP, so it has to be on this machine. */
export function emulatorProblem(hosts: { authHost: string; firestoreHost: string } = EMULATOR): string | null {
  for (const host of [hosts.authHost, hosts.firestoreHost]) {
    let here = false;
    try { here = isLocal(`http://${host}`); } catch {}
    if (!here) return `the emulator host ${host} is not on this machine`;
  }
  return null;
}

/** Why this address and this Firebase target do not belong together, or null. */
export function wrongTarget(url: string, emulated: boolean, hosts?: { authHost: string; firestoreHost: string }): string | null {
  const emulators = emulated ? emulatorProblem(hosts) : null;
  if (emulators) return emulators;
  let local;
  try { local = isLocal(url); } catch { return `${url} is not a web address`; }
  if (local && !emulated) return `${url} is on this machine, but the Firebase target is the real project ${PROJECT}. A local run needs the emulators (NEXT_PUBLIC_FIREBASE_EMULATOR=1 and their addresses).`;
  if (!local && emulated) return `${url} is not on this machine, but the Firebase target is the emulators.`;
  // A signed-in token is only ever taken to the live site or this machine.
  if (!local && new URL(url).origin !== LIVE) return `${url} is not the live site ${LIVE}.`;
  return null;
}

type Call = typeof call;

/** Throws unless the signed-in account is the test account and its household is it alone. */
export async function verifyTestHousehold(ask: Call, session: { idToken: string; email: string }) {
  if (session.email !== TEST_EMAIL) throw new Error('the signed-in account is not the test account');
  const { status, answer } = await ask(`${DOCUMENTS}/testHousehold/members`, { token: session.idToken });
  const listed = answer.fields?.emails?.arrayValue?.values?.map((value: { stringValue?: string }) => value.stringValue);
  if (status !== 200 || listed?.length !== 1 || listed[0] !== TEST_EMAIL) throw new Error(`this is not the test household (testHousehold/members answered ${status})`);
}

const testRecipes = async (ask: Call, token: string) => {
  const { status, answer } = await ask(`${DOCUMENTS}/testRecipes?pageSize=300`, { token });
  if (status !== 200) throw new Error(`the test library answered ${status}; are the rules deployed?`);
  return (answer.documents ?? []) as { name: string; fields: { title?: { stringValue: string } } }[];
};

/** The only thing the smoke deletes, and only once the household is the test one. */
export async function emptyTestLibrary(ask: Call, session: { idToken: string; email: string }): Promise<number> {
  await verifyTestHousehold(ask, session);
  const before = await testRecipes(ask, session.idToken);
  for (const doc of before) {
    if (!/\/documents\/testRecipes\/[^/]+$/.test(doc.name)) throw new Error(`refusing to delete ${doc.name}`);
    const { status } = await ask(`${FIRESTORE}/v1/${doc.name}`, { method: 'DELETE', token: session.idToken });
    if (status !== 200) throw new Error(`deleting a test recipe answered ${status}`);
  }
  return before.length;
}

/** Waits for this run's own event: an earlier run of the same commit does not count. */
export async function awaitRunEvent(query: (apl: string) => Promise<unknown[]>, run: string, { tries = 12, pause = 5000 } = {}) {
  const apl = `['${AXIOM_DATASET}'] | where column_ifexists("run", "") == "${run}" and column_ifexists("test", "") == "yes" and event == "julia-next.recipes" and action == "import" and outcome == "ok" | limit 1`;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if ((await query(apl)).length) return;
    await new Promise(done => setTimeout(done, pause));
  }
  throw new Error(`no tagged "recipes import ok" event of run ${run} arrived`);
}

/** A step's name as an event code: letters, dashes. */
export const stepCode = (step: string) => step.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 59) || 'unknown';

const reports = () => process.env.JULIA_SMOKE_REPORTS || join(homedir(), '.local/state/julia-proof/smoke');

async function logFailure(entry: Record<string, unknown>) {
  const file = join(reports(), 'smoke.jsonl');
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await appendFile(file, `${redact(JSON.stringify({ at: new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }) + ' Pacific', ...entry }), secrets)}\n`, { mode: 0o600 });
}

/** What points a shell at emulators. */
export const EMULATOR_VARIABLES = ['NEXT_PUBLIC_FIREBASE_EMULATOR', 'NEXT_PUBLIC_EMULATOR_PROJECT_ID', 'NEXT_PUBLIC_AUTH_EMULATOR_HOST', 'NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST'];

/** What a child process needs to start at all. Nothing else a shell holds is passed on. */
export const CHILD_VARIABLES = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR'];

export function childEnv(more: string[] = [], env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries([...CHILD_VARIABLES, ...more].flatMap(name => env[name] === undefined ? [] : [[name, env[name]!]]));
}

/**
 * The stored password is the live one, so a run against emulators never reads it, and a password
 * from a shell set up for emulators is never sent to the real project.
 */
export async function password({ emulated = EMULATED, given = process.env.JULIA_TEST_PASSWORD, stored = onePassword, env = process.env as Record<string, string | undefined> } = {}): Promise<string> {
  if (!emulated && given && EMULATOR_VARIABLES.some(name => env[name])) throw new Error('this shell is set up for emulators, so its JULIA_TEST_PASSWORD is not sent to the real project; unset it');
  if (emulated && !given) throw new Error('a run against emulators needs JULIA_TEST_PASSWORD; the 1Password one is the live password');
  const value = given || await stored('Julia Test Household', 'password').catch(() => {
    throw new Error('no JULIA_TEST_PASSWORD, and 1Password has no "Julia Test Household" item with a password');
  });
  secrets.push(value);
  return value;
}

async function call(url: string, { method = 'GET', token, body }: { method?: string; token?: string; body?: unknown } = {}, send: typeof fetch = fetch) {
  const response = await send(url, {
    // Nothing sent here, a password or a token, follows a redirect.
    method, redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}`, ...(EMULATED ? {} : { 'x-goog-user-project': PROJECT }) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, answer: await response.json().catch(() => ({})) as any };
}

type Session = { idToken: string; refreshToken: string; localId: string; email: string };
async function signIn(secret: string, send: typeof fetch = fetch): Promise<Session> {
  const { status, answer } = await call(`${AUTH}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', body: { email: TEST_EMAIL, password: secret, returnSecureToken: true },
  }, send);
  if (status !== 200) throw new Error(`the test account could not sign in (${answer.error?.message ?? status}); set it up with: pnpm smoke --setup`);
  // Whatever is printed or kept from here on has these taken out.
  // A real token is long; masking a short string would mask ordinary letters.
  for (const value of [answer.idToken, answer.refreshToken]) if (value?.length >= 8) secrets.push(value);
  return answer;
}

/** What the Firebase SDK keeps in the browser for a signed-in person, so that no popup is needed. */
const stored = (session: Session) => ({
  fbase_key: `firebase:authUser:${API_KEY}:[DEFAULT]`,
  value: {
    uid: session.localId, email: TEST_EMAIL, emailVerified: true, isAnonymous: false, apiKey: API_KEY, appName: '[DEFAULT]',
    providerData: [{ providerId: 'password', uid: TEST_EMAIL, email: TEST_EMAIL, displayName: null, phoneNumber: null, photoURL: null }],
    stsTokenManager: { refreshToken: session.refreshToken, accessToken: session.idToken, expirationTime: Date.now() + 3_500_000 },
    createdAt: String(Date.now()), lastLoginAt: String(Date.now()),
  },
});

/**
 * Tells the app's own server the run's name. A header override is sent again after a redirect,
 * with the Authorization header in it, so no redirect is followed: the request is stopped.
 */
export async function nameTheRun(page: any, base: string, run: string) {
  await page.route(`${base}/api/**`, async (route: any) => {
    const request = route.request();
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.fallback();
    try {
      const response = await route.fetch({ headers: { ...request.headers(), 'x-julia-run': run }, maxRedirects: 0, timeout: 120_000 });
      if (response.status() >= 300 && response.status() < 400) return await route.abort('blockedbyclient');
      await route.fulfill({ response });
    } catch {
      await route.abort('failed').catch(() => {});
    }
  });
}

/** Playwright's own debug logging prints every value sent to the browser, the session among them. */
const LOGGING = ['DEBUG', 'DEBUG_FILE', 'PWDEBUG'];

/**
 * Writes the signed-in session into the browser, only on the address that was verified: no
 * redirect, and the page's own origin is looked at by the same script that writes.
 */
export async function writeSession(page: any, base: string, entry: unknown) {
  const response = await page.goto(`${base}/api/health`, { timeout: 60_000 });
  if (response?.request().redirectedFrom()) throw new Error(`/api/health redirected to ${new URL(page.url()).origin}, so nothing was written there`);
  await page.evaluate(({ entry, origin }: { entry: unknown; origin: string }) => new Promise((done, fail) => {
    if (location.origin !== origin) return fail(new Error(`the page is on ${location.origin}, not ${origin}, so nothing was written`));
    const request = indexedDB.open('firebaseLocalStorageDb', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      const write = request.result.transaction('firebaseLocalStorage', 'readwrite');
      write.objectStore('firebaseLocalStorage').put(entry);
      write.oncomplete = () => { request.result.close(); done(null); };
      write.onerror = () => fail(write.error);
    };
  }), { entry, origin: new URL(base).origin });
}

/** `send` and `secret` are how a test watches what leaves this machine. */
export async function smoke(say: (line: string) => void, shots: string, { address = process.env.JULIA_VERIFY_URL!, send = fetch, secret = password, onContext = async (_context: any) => {} } = {}): Promise<number> {
  const base = address.replace(/\/$/, '');
  const wrong = wrongTarget(base, EMULATED);
  if (wrong) throw new Error(`refused: ${wrong}`);
  const local = isLocal(base);
  const ask: Call = (url, options) => call(url, options, send);
  const commit = process.env.JULIA_SMOKE_COMMIT || execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8', env: childEnv() as NodeJS.ProcessEnv }).trim();
  const started = Date.now();
  const title = `Smoke shortbread ${commit.slice(0, 8)} ${started}`;
  // This run's own name, carried by its events.
  const run = `smoke-${commit.slice(0, 8)}-${started.toString(36)}-${randomBytes(3).toString('hex')}`;
  const tell = (line: string) => say(redact(line, secrets));
  tell(`address ${base}\ncommit  ${commit}\nproject ${PROJECT}\nrun     ${run}`);

  for (const name of LOGGING) delete process.env[name];
  const { chromium } = await import('playwright');
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let page: any;
  let session: Session | undefined;
  const errors: string[] = [];
  const open = async (path: string) => { await page.goto(`${base}${path}`, { timeout: 60_000 }); };
  const shown = async (locator: any) => { await locator.first().waitFor({ timeout: 90_000 }); };
  const failed = async (step: string, exit: number, why: string) => {
    let reported = false;
    if (session) {
      reported = await send(`${base}/api/recipe-events`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${session.idToken}`, 'Content-Type': 'application/json', 'x-julia-run': run },
        body: JSON.stringify({ action: 'smoke', outcome: 'failed', code: stepCode(step) }),
      }).then(response => response.ok, () => false);
      // The site answers before Axiom is known to have the event, so arrival is not claimed.
      tell(reported ? 'the site answered the failure report; not verified in Axiom' : 'the site did not take the failure report');
    }
    await logFailure({ run, address: base, commit, step, exit, why, reported, verifiedInAxiom: false });
  };
  try {
    return await runSteps([
      // Before any sign-in: nothing signed in goes to an address that has not answered for itself.
      {
        name: 'the address serves this commit',
        exit: EXIT.failed,
        async run() {
          const response = await send(`${base}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
          const answer = await response.json().catch(() => ({})) as { status?: string; commit?: string };
          // A local server may name no commit; one it does name has to be this one.
          const other = local && !answer.commit ? false : answer.commit !== commit;
          if (response.status !== 200 || answer.status !== 'ok' || other) throw new Error(`/api/health answered ${response.status} with commit ${answer.commit}`);
          return String(answer.commit ?? 'local, no commit');
        },
      },
      { name: 'sign in to the test household', async run() { session = await signIn(await secret(), send); return TEST_EMAIL; } },
      { name: 'it is the test household', async run() { await verifyTestHousehold(ask, session!); } },
      {
        name: 'start a browser',
        async run() {
          // The browser loads whatever the address serves, so it is handed no credential.
          browser = await chromium.launch({ env: childEnv() });
          const context = await browser.newContext();
          await onContext(context);
          page = await context.newPage();
          await nameTheRun(page, base, run);
          page.on('pageerror', (error: Error) => errors.push(error.message));
          page.on('console', (message: any) => { if (message.type() === 'error') errors.push(message.text()); });
        },
      },
    ], [
      { name: 'the home page loads', async run() { await open('/'); await shown(page.getByText('what are we cooking today?')); if (errors.length) throw new Error(`browser errors: ${errors[0]}`); } },
      {
        name: 'the wall: the test account cannot read the real household',
        async run() {
          for (const path of ['recipes?pageSize=1', 'household/members']) {
            const { status } = await ask(`${DOCUMENTS}/${path}`, { token: session!.idToken });
            if (status !== 403) throw new Error(`reading ${path.split('?')[0]} answered ${status}, not 403`);
          }
          return 'recipes and household/members answer 403';
        },
      },
      { name: 'empty the test library', async run() { return `${await emptyTestLibrary(ask, session!)} removed`; } },
      {
        name: 'the site opens the test household',
        async run() {
          await writeSession(page, base, stored(session!));
          await open('/recipes');
          await shown(page.getByText(`Signed in as ${TEST_EMAIL}`));
        },
      },
      {
        name: 'import a pasted recipe and keep it',
        async run() {
          await open('/recipes/import');
          await page.getByLabel('Paste a link, or the recipe’s text').fill(`${title}\nIngredients\n${SAMPLE_RECIPE.ingredients}\nMethod\n${SAMPLE_RECIPE.steps}`);
          await page.getByRole('button', { name: 'Read recipe' }).click();
          await shown(page.locator('[data-testid="reading"], [data-testid="reading-problem"]'));
          if (await page.getByTestId('reading-problem').count()) throw new Error(`the AI reading failed: ${await page.getByTestId('reading-problem').innerText()}`);
          await page.getByRole('button', { name: 'Keep', exact: true }).click();
          await page.waitForURL(/\/recipes\/(?!new$|import$)[^/]+$/, { timeout: 60_000 });
          const kept = (await testRecipes(ask, session!.idToken)).map(doc => doc.fields.title?.stringValue);
          if (!kept.includes(title)) throw new Error('the recipe was not stored in the test library');
          return title;
        },
      },
      {
        name: 'open it again and start cooking',
        async run() {
          await page.reload();
          await shown(page.getByTestId('recipe-title').getByText(title));
          await page.getByRole('button', { name: 'Start cooking' }).click();
          await shown(page.getByRole('group', { name: 'Cook mode' }));
          await page.screenshot({ path: join(shots, 'cook-mode.png'), fullPage: true });
          if (errors.length) throw new Error(`browser errors: ${errors[0]}`);
          return join(shots, 'cook-mode.png');
        },
      },
      {
        name: 'the run’s events reached Axiom tagged as tests',
        async run() {
          if (local) return 'not looked for on a local server';
          await awaitRunEvent(async apl => (await axiomReader(Math.ceil((Date.now() - started) / 1000) + 30))(apl), run);
          return `recipes import ok, test=yes, run=${run}`;
        },
      },
    ], tell, failed);
  } finally {
    if (page) await page.screenshot({ path: join(shots, 'last.png') }).catch(() => {});
    await browser?.close();
  }
}

/** Makes the test account and its list. Safe to run again. It needs this machine's Firebase CLI session. */
async function setup(say: (line: string) => void): Promise<number> {
  let token = 'owner';
  let secret = '';
  const admin = async (url: string, options: { method?: string; body?: unknown }) => {
    const found = await call(url, { ...options, token });
    if (found.status !== 200) throw new Error(`${new URL(url).pathname} answered ${found.status} ${found.answer.error?.status ?? ''}`);
    return found.answer;
  };
  const accounts = `${AUTH}/v1/projects/${PROJECT}/accounts`;
  return runSteps([
    { name: 'read the password', async run() { secret = await password(); if (secret.length < 20) throw new Error('the password must be at least 20 characters'); } },
    { name: 'use the Firebase CLI session', async run() { if (!EMULATED) token = await (await import('./firebase-session.mjs')).accessToken(); } },
  ], [
    {
      name: 'allow password sign-in',
      async run() {
        if (!EMULATED) await admin(`${AUTH}/admin/v2/projects/${PROJECT}/config?updateMask=signIn.email.enabled,signIn.email.passwordRequired`, { method: 'PATCH', body: { signIn: { email: { enabled: true, passwordRequired: true } } } });
      },
    },
    {
      name: 'make the test account',
      async run() {
        const found = await admin(`${accounts}:lookup`, { method: 'POST', body: { email: [TEST_EMAIL] } });
        const localId = found.users?.[0]?.localId;
        const body = { email: TEST_EMAIL, password: secret, emailVerified: true };
        await admin(localId ? `${accounts}:update` : accounts, { method: 'POST', body: localId ? { ...body, localId } : body });
        return localId ? 'password reset' : 'created';
      },
    },
    {
      name: 'write the test household list',
      async run() {
        await admin(`${DOCUMENTS}/testHousehold/members`, { method: 'PATCH', body: { fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } } });
      },
    },
    {
      name: 'the deployed rules let the test account in',
      async run() {
        const { idToken } = await signIn(secret);
        const { status } = await call(`${DOCUMENTS}/testHousehold/members`, { token: idToken });
        if (status !== 200) throw new Error(`answered ${status}; deploy them from main: npx firebase deploy --only firestore:rules --project ${PROJECT}`);
      },
    },
  ], say, (step, exit, why) => logFailure({ setup: true, step, exit, why }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const shots = join(reports(), new Date().toISOString().replace(/[:.]/g, '-'));
  const lines: string[] = [];
  const say = (line: string) => { const safe = redact(line, secrets); lines.push(safe); console.log(safe); };
  const refuse = async (why: string) => {
    say(`SMOKE COULD NOT RUN: ${why}`);
    process.exitCode = EXIT.couldNotRun;
    await logFailure({ step: 'start', exit: EXIT.couldNotRun, why, address: process.env.JULIA_VERIFY_URL ?? null });
  };
  try {
    const url = process.env.JULIA_VERIFY_URL;
    const tracing = tracingProblem();
    const emulators = EMULATED ? emulatorProblem() : null;
    if (tracing) await refuse(`refused: ${tracing}`);
    else if (emulators) await refuse(`refused: ${emulators}`);
    else if (args.length === 1 && args[0] === '--setup') process.exitCode = await setup(say);
    else if (args.length || !url) await refuse('usage: JULIA_VERIFY_URL=<address> pnpm smoke  |  pnpm smoke --setup');
    else {
      await mkdir(shots, { recursive: true, mode: 0o700 });
      process.exitCode = await smoke(say, shots);
      await writeFile(join(shots, 'report.txt'), `${lines.join('\n')}\nexit ${process.exitCode}\n`, { mode: 0o600 });
      console.log(`report: ${join(shots, 'report.txt')}`);
    }
  } catch (error) {
    await refuse((error as Error).message);
  }
}
