import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { chromium, type Browser, type Page } from 'playwright';

import { awaitReview, keepReviewed, pasteAndRead } from '../../../../../scripts/card-run.ts';
import { signIn, signInPage } from '../../../../../scripts/test-session.ts';
import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { TEST_EMAIL } from '../../../../../lib/test-household.ts';
import { TODD, firestoreDocuments, resetHousehold } from './household';

// `keepReviewed` is what a card's run on the live site keeps a recipe with (scripts/card-run.ts).
// It drives a Playwright page, so this opens one of its own on the run's server, signed in as the
// account the live runs use.

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
// A recipe the stand-in AI knows.
const TITLE = SAMPLE_RECIPE.title;
const TEXT = `${TITLE}\nIngredients\n${SAMPLE_RECIPE.ingredients}\nMethod\n${SAMPLE_RECIPE.steps}`;
const PASSWORD = 'emulator-only-password';

async function ok(response: Response) {
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}: ${await response.text()}`);
  return response.json();
}

const kept = async (collection: string) => ((await ok(await fetch(`${firestoreDocuments()}/${collection}?pageSize=100`, { headers: OWNER }))).documents ?? [])
  .map(({ name, fields }) => ({ id: name.split('/').at(-1), title: fields.title.stringValue }));

let browser: Browser;
let page: Page;
let base: string;

test.beforeEach(async ({ app, browser: screen }) => {
  await resetHousehold();
  await ok(await fetch(`${firestoreDocuments()}/testHousehold/members`, {
    method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } }),
  }));
  // firestore.rules takes a verified address only.
  const auth = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1`;
  const account = await ok(await fetch(`${auth}/accounts:signUp?key=any`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: TEST_EMAIL, password: PASSWORD }),
  }));
  await ok(await fetch(`${auth}/projects/${process.env.NEXT_PUBLIC_EMULATOR_PROJECT_ID}/accounts:update`, {
    method: 'POST', headers: OWNER, body: JSON.stringify({ localId: account.localId, emailVerified: true }),
  }));
  await app.open('/');
  base = await screen.evaluate(() => location.origin);
  browser = await chromium.launch();
  page = await (await browser.newContext()).newPage();
  // The dev server compiles each page on its first visit.
  page.setDefaultTimeout(180_000);
  await signInPage(page, base, await signIn(PASSWORD));
});
test.afterEach(async () => browser.close());

async function review() {
  await pasteAndRead(page, base, TEXT);
  await awaitReview(page);
}

/** What keeping stopped with, or nothing where it kept. */
const stoppedWith = (run: () => Promise<void>) => run().then(() => '', (error: Error) => error.message);

async function keep() {
  await review();
  await keepReviewed(page);
}

test('a card run deletes the copy an earlier run left and keeps again', { tags: ['household'] }, async () => {
  await keep();
  const [earlier] = await kept('testRecipes');
  await keep();
  const now = await kept('testRecipes');
  expect(now.map(recipe => recipe.title)).toEqual([TITLE]);
  expect(now[0].id === earlier.id).toBe(false);
  expect(page.url().endsWith(`/recipes/${now[0].id}`)).toBe(true);
});

test('a card run stops at a copy under another title, and deletes nothing', { tags: ['household'] }, async () => {
  await keep();
  await review();
  await page.getByLabel('Title', { exact: true }).fill(`${TITLE}, renamed`);
  expect(await stoppedWith(() => keepReviewed(page))).toContain(`You already have this: ${TITLE}`);
  expect((await kept('testRecipes')).map(recipe => recipe.title)).toEqual([TITLE]);
});

test('a card run signed in as anyone else stops at a copy, and deletes nothing', { tags: ['household'] }, async () => {
  // A second browser, signed in through the app's own button as a member of the real household.
  page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(180_000);
  await page.goto(`${base}/recipes`);
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  const chooser = await popup;
  await chooser.waitForLoadState();
  await chooser.locator('#add-account-button').click();
  await chooser.locator('#email-input').fill(TODD);
  await chooser.locator('#sign-in').click();
  await page.getByText(`Signed in as ${TODD}.`).waitFor();
  await keep();
  expect(await stoppedWith(keep)).toContain(`You already have this: ${TITLE}`);
  expect((await kept('recipes')).map(recipe => recipe.title)).toEqual([TITLE]);
});
