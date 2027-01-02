// `pnpm smoke` signs in to the live site as the test household (lib/test-household.ts), empties
// that household's data but the seed (scripts/smoke-seed.ts), checks that the real household refuses
// it, and screenshots its shopping list and recipes. Google blocks automated browsers, so this is how an agent gets a signed-in session.
//   pnpm smoke --setup   once, after the rules are deployed: password sign-in on, the account and
//                        its member list made or reset, the test data emptied, the two
//                        seed recipes and the salt staple written afresh
//   pnpm smoke           each run; JULIA_VERIFY_URL names another address
//
//   pnpm smoke --test-site [--setup]   the same on the test site's project (JUL-511), where the
//         account also has to be refused by the real household's project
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

import { AUTH_ORIGIN, EMULATED, EMULATOR, FIRESTORE_ORIGIN, jobConfig } from '../lib/firebase-project.ts';
import { TEST_SITE_ADDRESS, TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { indexFor, libraryFor, TEST_EMAIL } from '../lib/test-household.ts';
import { entryWrite, writeOf, type Fields } from './backup-format.ts';
import { HOUSEHOLD_PROJECT } from './backup-firestore.ts';
import { firestoreFields, SEED_RECIPES, SEED_STAPLES } from './smoke-seed.ts';
import { googleRefusal, Refusal, safeMessage } from './safe-error.ts';
import { enterHousehold } from './doorway.ts';
import { testSession, testSite, type Session } from './test-session.ts';

const LIVE = 'https://julia-next-hazel.vercel.app';
const TEST_SITE = process.argv.includes('--test-site');
const CONFIG = TEST_SITE ? TEST_SITE_FIREBASE_CONFIG : jobConfig('smoke');
const PROJECT = CONFIG.projectId;
const { call, password, signIn, signInPage } = testSession(CONFIG);
const DOCUMENTS = `${FIRESTORE_ORIGIN}/v1/projects/${PROJECT}/databases/(default)/documents`;

const isLocal = (address: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname);

const SITE = TEST_SITE ? `https://${TEST_SITE_ADDRESS}` : LIVE;
const base = new URL(process.env.JULIA_VERIFY_URL || SITE).origin;

const RECIPES = libraryFor(TEST_EMAIL).recipes;

/** What --setup writes and no run deletes. */
const SEED: Record<string, { id: string }[]> = { testRecipes: SEED_RECIPES, testStaples: SEED_STAPLES };

/** Makes or resets the test account, its member list and its seed, with the project owner's session. */
async function setup(secret: string) {
  let token = 'owner';
  if (!EMULATED) {
    token = await (await import('./firebase-session.mjs')).accessToken();
    const { ensurePasswordSignIn } = await import('./provision-firebase.mjs');
    console.log(`password sign-in: ${await ensurePasswordSignIn({ id: PROJECT }, token)}`);
  }
  const admin = async (url: string, method: string, body: unknown) => {
    const { status, answer } = await call(url, { method, token, body });
    if (status !== 200) throw googleRefusal(url, status, answer);
    return answer;
  };
  const accounts = `${AUTH_ORIGIN}/v1/projects/${PROJECT}/accounts`;
  const found = (await admin(`${accounts}:lookup`, 'POST', { email: [TEST_EMAIL] })).users?.[0];
  if (found && found.email !== TEST_EMAIL) throw new Refusal('the lookup answered with another account; nothing was changed');
  const account = { email: TEST_EMAIL, password: secret, emailVerified: true };
  await admin(found ? `${accounts}:update` : accounts, 'POST', found ? { ...account, localId: found.localId } : account);
  console.log(`test account: ${found ? 'password reset' : 'created'}`);
  await admin(`${DOCUMENTS}/testHousehold/members`, 'PATCH', { fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } });
  console.log('test household list: written');
  for (const [collection, documents] of Object.entries(SEED)) {
    // With no field mask a PATCH replaces the whole document, or makes it.
    for (const document of documents) {
      if (collection !== RECIPES) {
        await admin(`${DOCUMENTS}/${collection}/${document.id}`, 'PATCH', { fields: firestoreFields(document) });
        continue;
      }
      // A recipe and its index entry in one commit, as the app writes them (lib/recipe-index.ts).
      await admin(`${DOCUMENTS}:commit`, 'POST', { writes: [
        writeOf(PROJECT, { path: `${collection}/${document.id}`, fields: firestoreFields(document) as Fields }),
        entryWrite(PROJECT, indexFor(RECIPES), [document.id]),
      ] });
    }
    console.log(`seeded ${collection}: ${documents.length} written`);
  }
}

/** Deletes the test household's data, signed in as it, so firestore.rules hold this to it too. */
async function empty({ idToken: token }: Session) {
  const { status, answer } = await call(`${DOCUMENTS}/testHousehold/members`, { token });
  const listed = answer.fields?.emails?.arrayValue?.values?.map((value: { stringValue?: string }) => value.stringValue);
  if (status !== 200 || listed?.join() !== TEST_EMAIL) throw new Refusal(`this is not the test household (its list answered ${status}); are the rules deployed?`);
  for (const collection of ['testShopping', 'testStaples', 'testAisles', 'testAisleOrder', 'testRecipes']) {
    let removed = 0;
    for (;;) {
      const page = await call(`${DOCUMENTS}/${collection}?pageSize=300`, { token });
      if (page.status !== 200) throw new Refusal(`reading ${collection} answered ${page.status}; are the rules deployed?`);
      const kept = new Set(SEED[collection]?.map(document => document.id));
      const documents = ((page.answer.documents ?? []) as { name: string }[]).filter(({ name }) => !kept.has(name.split('/').at(-1)!));
      if (!documents.length) break;
      for (const { name } of documents) {
        if (!new RegExp(`^projects/${PROJECT}/databases/\\(default\\)/documents/${collection}/[^/]+$`).test(name)) throw new Refusal(`refusing to delete a document that is not in ${collection} of ${PROJECT}`);
        const gone = collection === RECIPES
          ? await call(`${DOCUMENTS}:commit`, { method: 'POST', token, body: { writes: [{ delete: name }, entryWrite(PROJECT, indexFor(RECIPES), [name.split('/').at(-1)!], { gone: true })] } })
          : await call(`${FIRESTORE_ORIGIN}/v1/${name}`, { method: 'DELETE', token });
        if (gone.status !== 200) throw new Refusal(`deleting from ${collection} answered ${gone.status}`);
        removed += 1;
      }
    }
    console.log(`emptied ${collection}: ${removed} removed`);
  }
}

/** A real attempt on the real household's data, which has to be refused. */
async function wall({ idToken: token }: Session) {
  for (const path of ['household/members', 'recipes?pageSize=1', 'recipeIndex/all', 'shopping?pageSize=1', 'staples?pageSize=1', 'aisles?pageSize=1', 'aisleOrder?pageSize=1']) {
    const { status } = await call(`${DOCUMENTS}/${path}`, { token });
    console.log(`real household, GET ${path.split('?')[0]} as ${TEST_EMAIL}: ${status}`);
    if (status !== 403) throw new Refusal('the real household did not refuse the test account');
  }
}

/** The test site's account is nobody to the real household's project. */
async function apart({ idToken: token }: Session) {
  for (const path of ['household/members', 'recipes?pageSize=1', 'testRecipes?pageSize=1']) {
    const { status } = await call(`${FIRESTORE_ORIGIN}/v1/projects/${HOUSEHOLD_PROJECT}/databases/(default)/documents/${path}`, { token });
    console.log(`project ${HOUSEHOLD_PROJECT}, GET ${path.split('?')[0]} with a ${PROJECT} sign-in: ${status}`);
    if (status !== 401 && status !== 403) throw new Refusal('the real project did not refuse the test site\'s sign-in');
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
        .catch(() => { throw new Refusal(`"${title}" is not listed; run: pnpm smoke --setup`); });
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
  if (args.some(arg => arg !== '--setup' && arg !== '--test-site')) throw new Refusal('usage: pnpm smoke [--test-site] [--setup]');
  const setUp = args.includes('--setup');
  // A password or a token goes only to the live site with the real project, the test site's address
  // with its project, or to this machine.
  if (EMULATED ? TEST_SITE || !isLocal(base) || [EMULATOR.authHost, EMULATOR.firestoreHost].some(host => !isLocal(`http://${host}`)) : base !== SITE && !(TEST_SITE && isLocal(base))) {
    throw new Refusal(`refused: ${base} with ${EMULATED ? 'the emulators' : `the real project ${PROJECT}`}`);
  }
  // The test household lives in the household's project, and the test site's run asks it one refusal.
  await enterHousehold('smoke');
  // The test account's few documents, and the two pages its browser opens.
  if (TEST_SITE && !EMULATED) {
    await testSite.start(200);
    await testSite.appReads(50);
  }
  const secret = await password(setUp);
  if (setUp) await setup(secret);
  const session = await signIn(secret);
  await empty(session);
  if (TEST_SITE) await apart(session);
  if (!setUp) {
    await wall(session);
    await look(session);
  }
  console.log('SMOKE PASSED');
} catch (error) {
  console.error(`SMOKE FAILED: ${safeMessage(error)}`);
  process.exitCode = 1;
}
