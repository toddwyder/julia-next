// `pnpm smoke` signs in to the live site as the test household (lib/test-household.ts), empties
// that household's data but the seed (scripts/smoke-seed.ts), checks that the real household refuses
// it, and screenshots its shopping list and recipes. Google blocks automated browsers, so this is how an agent gets a signed-in session.
//   pnpm smoke --setup   once, after the rules are deployed: password sign-in on, the account and
//                        its member list made or reset, the test data emptied, the two
//                        seed recipes and the salt staple written afresh
//   pnpm smoke           each run; JULIA_VERIFY_URL names another address
//
// --setup makes the password at random and keeps it in ~/.local/state/julia-secrets/test-household,
// for its owner only; it is never printed. With that file gone, --setup makes another and resets the
// account. --setup also needs this machine's Firebase CLI session. Exit 0: passed. 1: a step failed.
//
// Against emulators, set the variables the app was started with (NEXT_PUBLIC_FIREBASE_EMULATOR=1
// among them) and JULIA_VERIFY_URL to the local app. Their password is kept in a file of its own.
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from '../lib/firebase-project.ts';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { firestoreFields, SEED_RECIPES, SEED_STAPLES } from './smoke-seed.ts';
import { AUTH, call, password, signIn, signInPage, type Session } from './test-session.ts';

const LIVE = 'https://julia-next-hazel.vercel.app';
const PROJECT = FIREBASE_WEB_CONFIG!.projectId;
const FIRESTORE = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';
const DOCUMENTS = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`;

const isLocal = (address: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname);

const base = new URL(process.env.JULIA_VERIFY_URL || LIVE).origin;

/** What --setup writes and no run deletes. */
const SEED: Record<string, { id: string }[]> = { testRecipes: SEED_RECIPES, testStaples: SEED_STAPLES };

/** Makes or resets the test account, its member list and its seed, with the project owner's session. */
async function setup(secret: string) {
  let token = 'owner';
  if (!EMULATED) {
    token = await (await import('./firebase-session.mjs')).accessToken();
    const { ensurePasswordSignIn, HOUSEHOLD } = await import('./provision-firebase.mjs');
    console.log(`password sign-in: ${await ensurePasswordSignIn(HOUSEHOLD, token)}`);
  }
  const admin = async (url: string, method: string, body: unknown) => {
    const { status, answer } = await call(url, { method, token, body });
    if (status !== 200) throw new Error(`${new URL(url).pathname} answered ${status} ${answer.error?.status ?? ''}`);
    return answer;
  };
  const accounts = `${AUTH}/v1/projects/${PROJECT}/accounts`;
  const found = (await admin(`${accounts}:lookup`, 'POST', { email: [TEST_EMAIL] })).users?.[0];
  if (found && found.email !== TEST_EMAIL) throw new Error('the lookup answered with another account; nothing was changed');
  const account = { email: TEST_EMAIL, password: secret, emailVerified: true };
  await admin(found ? `${accounts}:update` : accounts, 'POST', found ? { ...account, localId: found.localId } : account);
  console.log(`test account: ${found ? 'password reset' : 'created'}`);
  await admin(`${DOCUMENTS}/testHousehold/members`, 'PATCH', { fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } });
  console.log('test household list: written');
  for (const [collection, documents] of Object.entries(SEED)) {
    // With no field mask a PATCH replaces the whole document, or makes it.
    for (const document of documents) await admin(`${DOCUMENTS}/${collection}/${document.id}`, 'PATCH', { fields: firestoreFields(document) });
    console.log(`seeded ${collection}: ${documents.length} written`);
  }
}

/** Deletes the test household's data, signed in as it, so firestore.rules hold this to it too. */
async function empty({ idToken: token }: Session) {
  const { status, answer } = await call(`${DOCUMENTS}/testHousehold/members`, { token });
  const listed = answer.fields?.emails?.arrayValue?.values?.map((value: { stringValue?: string }) => value.stringValue);
  if (status !== 200 || listed?.join() !== TEST_EMAIL) throw new Error(`this is not the test household (its list answered ${status}); are the rules deployed?`);
  for (const collection of ['testShopping', 'testStaples', 'testAisles', 'testAisleOrder', 'testRecipes']) {
    let removed = 0;
    for (;;) {
      const page = await call(`${DOCUMENTS}/${collection}?pageSize=300`, { token });
      if (page.status !== 200) throw new Error(`reading ${collection} answered ${page.status}; are the rules deployed?`);
      const kept = new Set(SEED[collection]?.map(document => document.id));
      const documents = ((page.answer.documents ?? []) as { name: string }[]).filter(({ name }) => !kept.has(name.split('/').at(-1)!));
      if (!documents.length) break;
      for (const { name } of documents) {
        if (!new RegExp(`^projects/${PROJECT}/databases/\\(default\\)/documents/${collection}/[^/]+$`).test(name)) throw new Error(`refusing to delete ${name}`);
        const gone = await call(`${FIRESTORE}/v1/${name}`, { method: 'DELETE', token });
        if (gone.status !== 200) throw new Error(`deleting from ${collection} answered ${gone.status}`);
        removed += 1;
      }
    }
    console.log(`emptied ${collection}: ${removed} removed`);
  }
}

/** A real attempt on the real household's data, which has to be refused. */
async function wall({ idToken: token }: Session) {
  for (const path of ['household/members', 'recipes?pageSize=1', 'shopping?pageSize=1', 'staples?pageSize=1', 'aisles?pageSize=1', 'aisleOrder?pageSize=1']) {
    const { status, answer } = await call(`${DOCUMENTS}/${path}`, { token });
    console.log(`real household, GET ${path.split('?')[0]} as ${TEST_EMAIL}: ${status} ${answer.error?.status ?? ''}`);
    if (status !== 403) throw new Error('the real household did not refuse the test account');
  }
}

/** Signs a browser in by writing what the Firebase SDK keeps there, then opens the shopping list. */
async function look(session: Session) {
  const shots = join(homedir(), '.local/state/julia-proof/smoke', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(shots, { recursive: true, mode: 0o700 });
  // Before Playwright is loaded, which reads these once.
  for (const name of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG']) delete process.env[name];
  const { chromium } = await import('playwright');
  // The browser loads whatever the address serves, so it is handed nothing from this shell.
  const browser = await chromium.launch({ env: { PATH: process.env.PATH!, HOME: process.env.HOME! } });
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
    const health = await signInPage(page, base, session);
    console.log(`${page.url()} -> ${health}`);
    await page.screenshot({ path: join(shots, 'health.png') });
    await page.goto(`${base}/shopping`);
    await page.getByText(`Signed in as ${TEST_EMAIL}`).waitFor({ timeout: 90_000 });
    await page.getByText('Nothing on the list yet.').waitFor();
    await page.screenshot({ path: join(shots, 'shopping.png'), fullPage: true });
    console.log(`${page.url()} signed in as ${TEST_EMAIL}, the list is empty`);
    await page.goto(`${base}/recipes`);
    for (const { title } of SEED_RECIPES) {
      await page.getByRole('link', { name: title }).waitFor()
        .catch(() => { throw new Error(`"${title}" is not listed; run: pnpm smoke --setup`); });
    }
    await page.screenshot({ path: join(shots, 'recipes.png'), fullPage: true });
    console.log(`${page.url()} lists ${SEED_RECIPES.map(recipe => recipe.title).join(' and ')}`);
    console.log(`screenshots: ${shots}`);
  } finally {
    await browser.close();
  }
}

try {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.join() !== '' && args.join() !== '--setup') throw new Error('usage: pnpm smoke [--setup]');
  // A password or a token goes only to the live site with the real project, or to this machine with emulators.
  if (EMULATED ? !isLocal(base) || [EMULATOR.authHost, EMULATOR.firestoreHost].some(host => !isLocal(`http://${host}`)) : base !== LIVE) {
    throw new Error(`refused: ${base} with ${EMULATED ? 'the emulators' : `the real project ${PROJECT}`}`);
  }
  const secret = await password(args[0] === '--setup');
  if (args[0] === '--setup') await setup(secret);
  const session = await signIn(secret);
  await empty(session);
  if (args[0] !== '--setup') {
    await wall(session);
    await look(session);
  }
  console.log('SMOKE PASSED');
} catch (error) {
  console.error(`SMOKE FAILED: ${(error as Error).message.split('\n')[0]}`);
  process.exitCode = 1;
}
