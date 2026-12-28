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
// is not a pass. Each run's report is kept in ~/.local/state/julia-proof/smoke/.
//
// Against a local server and emulators, set the emulator variables the app was started with
// (NEXT_PUBLIC_FIREBASE_EMULATOR=1 among them); the events are then not looked for.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from '../lib/firebase-project.ts';
// A recipe the local stand-in reader knows too, so a local run needs no AI.
import { SAMPLE_RECIPE } from '../lib/recipe-reading/stand-in.js';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { axiomReader, onePassword, secrets } from './observe-read.ts';

export const EXIT = { passed: 0, failed: 1, couldNotRun: 2 } as const;

export type Step = { name: string; run(): Promise<string | void> };

/**
 * Runs the steps in order and stops at the first that throws. A step before `proving` could not
 * run; from there on it is the live site that failed.
 */
export async function runSteps(prepare: Step[], proving: Step[], say: (line: string) => void): Promise<number> {
  for (const [steps, exit] of [[prepare, EXIT.couldNotRun], [proving, EXIT.failed]] as const) {
    for (const step of steps) {
      try {
        const seen = await step.run();
        say(`ok    ${step.name}${seen ? `: ${seen}` : ''}`);
      } catch (error) {
        const why = (error as Error).message.split('\n')[0];
        say(`${exit === EXIT.failed ? 'FAIL' : 'STOP'}  ${step.name}: ${why}`);
        say(exit === EXIT.failed ? `SMOKE FAILED at "${step.name}". The live site is not proven: treat it as an incident.` : `SMOKE COULD NOT RUN at "${step.name}". This is not a pass.`);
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

async function password(): Promise<string> {
  const value = process.env.JULIA_TEST_PASSWORD || await onePassword('Julia Test Household', 'password').catch(() => {
    throw new Error('no JULIA_TEST_PASSWORD, and 1Password has no "Julia Test Household" item with a password');
  });
  secrets.push(value);
  return value;
}

async function call(url: string, { method = 'GET', token, body }: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(url, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}`, ...(EMULATED ? {} : { 'x-goog-user-project': PROJECT }) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, answer: await response.json().catch(() => ({})) as any };
}

type Session = { idToken: string; refreshToken: string; localId: string };
async function signIn(secret: string): Promise<Session> {
  const { status, answer } = await call(`${AUTH}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', body: { email: TEST_EMAIL, password: secret, returnSecureToken: true },
  });
  if (status !== 200) throw new Error(`the test account could not sign in (${answer.error?.message ?? status}); set it up with: pnpm smoke --setup`);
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

async function smoke(say: (line: string) => void, shots: string): Promise<number> {
  const base = process.env.JULIA_VERIFY_URL!.replace(/\/$/, '');
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(base);
  const commit = process.env.JULIA_SMOKE_COMMIT || execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).trim();
  const started = Date.now();
  const title = `Smoke shortbread ${commit.slice(0, 8)} ${started}`;
  say(`address ${base}\ncommit  ${commit}\nproject ${PROJECT}`);

  const { chromium } = await import('playwright');
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let page: any;
  let session: Session;
  const errors: string[] = [];
  const open = async (path: string) => { await page.goto(`${base}${path}`, { timeout: 60_000 }); };
  const shown = async (locator: any) => { await locator.first().waitFor({ timeout: 90_000 }); };
  const recipeDocs = async () => {
    const { status, answer } = await call(`${DOCUMENTS}/testRecipes?pageSize=300`, { token: session.idToken });
    if (status !== 200) throw new Error(`the test library answered ${status}; are the rules deployed?`);
    return (answer.documents ?? []) as { name: string; fields: { title?: { stringValue: string } } }[];
  };
  try {
    return await runSteps([
      { name: 'sign in to the test household', async run() { session = await signIn(await password()); return TEST_EMAIL; } },
      {
        name: 'start a browser',
        async run() {
          browser = await chromium.launch();
          page = await (await browser.newContext()).newPage();
          page.on('pageerror', (error: Error) => errors.push(error.message));
          page.on('console', (message: any) => { if (message.type() === 'error') errors.push(message.text()); });
        },
      },
    ], [
      {
        name: 'the address serves this commit',
        async run() {
          const { status, answer } = await call(`${base}/api/health`);
          // A local server names no commit.
          if (status !== 200 || answer.status !== 'ok' || (!local && answer.commit !== commit)) throw new Error(`/api/health answered ${status} with commit ${answer.commit}`);
          return String(answer.commit ?? 'local, no commit');
        },
      },
      { name: 'the home page loads', async run() { await open('/'); await shown(page.getByText('what are we cooking today?')); if (errors.length) throw new Error(`browser errors: ${errors[0]}`); } },
      {
        name: 'the wall: the test account cannot read the real household',
        async run() {
          for (const path of ['recipes?pageSize=1', 'household/members']) {
            const { status } = await call(`${DOCUMENTS}/${path}`, { token: session.idToken });
            if (status !== 403) throw new Error(`reading ${path.split('?')[0]} answered ${status}, not 403`);
          }
          return 'recipes and household/members answer 403';
        },
      },
      {
        name: 'empty the test library',
        async run() {
          const before = await recipeDocs();
          for (const doc of before) {
            const { status } = await call(`${FIRESTORE}/v1/${doc.name}`, { method: 'DELETE', token: session.idToken });
            if (status !== 200) throw new Error(`deleting a test recipe answered ${status}`);
          }
          return `${before.length} removed`;
        },
      },
      {
        name: 'the site opens the test household',
        async run() {
          await open('/api/health');
          await page.evaluate((entry: unknown) => new Promise((done, fail) => {
            const request = indexedDB.open('firebaseLocalStorageDb', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
            request.onerror = () => fail(request.error);
            request.onsuccess = () => {
              const write = request.result.transaction('firebaseLocalStorage', 'readwrite');
              write.objectStore('firebaseLocalStorage').put(entry);
              write.oncomplete = () => { request.result.close(); done(null); };
              write.onerror = () => fail(write.error);
            };
          }), stored(session));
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
          const kept = (await recipeDocs()).map(doc => doc.fields.title?.stringValue);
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
          if (local || EMULATED) return 'not looked for on a local server';
          const APL = `['${AXIOM_DATASET}'] | where column_ifexists("test", "") == "yes" and event == "julia-next.recipes" and action == "import" and outcome == "ok" and commit == "${commit}" | limit 1`;
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const query = await axiomReader(Math.ceil((Date.now() - started) / 1000) + 30);
            if ((await query(APL)).length) return 'recipes import ok, test=yes';
            await new Promise(done => setTimeout(done, 5000));
          }
          throw new Error('no tagged "recipes import ok" event arrived within a minute');
        },
      },
    ], say);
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
  ], say);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const shots = join(process.env.JULIA_SMOKE_REPORTS || join(homedir(), '.local/state/julia-proof/smoke'), new Date().toISOString().replace(/[:.]/g, '-'));
  const lines: string[] = [];
  const say = (line: string) => { const safe = redact(line, secrets); lines.push(safe); console.log(safe); };
  try {
    if (args.length === 1 && args[0] === '--setup') process.exitCode = await setup(say);
    else if (args.length || !process.env.JULIA_VERIFY_URL) {
      say('SMOKE COULD NOT RUN: usage: JULIA_VERIFY_URL=<address> pnpm smoke  |  pnpm smoke --setup');
      process.exitCode = EXIT.couldNotRun;
    } else {
      await mkdir(shots, { recursive: true });
      process.exitCode = await smoke(say, shots);
      await writeFile(join(shots, 'report.txt'), `${lines.join('\n')}\nexit ${process.exitCode}\n`);
      console.log(`report: ${join(shots, 'report.txt')}`);
    }
  } catch (error) {
    say(`SMOKE COULD NOT RUN: ${(error as Error).message}`);
    process.exitCode = EXIT.couldNotRun;
  }
}
