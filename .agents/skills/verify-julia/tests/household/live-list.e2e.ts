// The one live recipe list per app session (JUL-472, lib/live-library.ts): an open list follows the
// other person, the screens ask the server for the collection once, and a list that is refused or
// cut off says so and is reported.
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { chromium } from 'playwright';

import { LONG_DROP_MS } from '../../../../../lib/live-library';
import {
  KATINA, RULES, TODD, firestoreDocuments, firestoreOrigin, publishRules, readingSettled,
  recordRecipeEvents, resetHousehold, rows, signIn,
} from './household';

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const UNREACHABLE = 'Julia could not reach the recipe library. Check the connection and try again.';
const TEXT = 'Lantern Loaf\nIngredients\n3 cups flour\n1 teaspoon salt\nMethod\nKnead the dough.\nBake until golden.';
const BOX = 'Paste a link, or the recipe’s text';
const REFUSING = RULES.replace('match /recipes/{id} {\n      allow read, delete: if isHousehold();', 'match /recipes/{id} {\n      allow delete: if isHousehold();');

test.beforeEach(async () => {
  await resetHousehold();
  await recipe('soup', 'Leek Soup');
  await recipe('cake', 'Plain Cake');
});

/** A kept recipe, written past the rules. */
async function recipe(id: string, title: string) {
  const fields = Object.fromEntries(Object.entries({ id, title, ingredients: 'flour', steps: 'Cook.', createdAt: '2026-12-28T00:00:00.000Z' })
    .map(([key, stringValue]) => [key, { stringValue }]));
  const response = await fetch(`${firestoreDocuments()}/recipes/${id}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
}

/** The recipe titles the list shows, in its order. */
const listed = browser => () => browser.evaluate(() => [...document.querySelectorAll('ul[aria-label="Recipes"] li a')].map(link => link.textContent));
const tab = (screen, name: 'Library' | 'Shopping List') => screen.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
const loads = events => events.filter(event => event.action === 'load');

/** Katina's own browser, signed in: nothing is shared with Todd's but the household. */
async function katinasBrowser(origin: string) {
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(`${origin}/recipes`);
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  const chooser = await popup;
  await chooser.waitForLoadState('domcontentloaded');
  await chooser.locator('#add-account-button').click();
  await chooser.locator('#email-input').fill(KATINA);
  await chooser.locator('#sign-in').click();
  await page.getByText(`Signed in as ${KATINA}`).waitFor();
  return { browser, page };
}

test('what one member adds, changes or deletes shows on the other’s open list, and after they come back to it', { tags: ['household'] }, async ({ browser, screen }) => {
  await signIn(browser, TODD);
  await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Plain Cake']);
  const origin = new URL(await browser.url()).origin;
  const katina = await katinasBrowser(origin);
  try {
    const { page } = katina;
    await page.getByRole('link', { name: 'Add recipe' }).first().click();
    await page.getByLabel('Recipe Title').fill('Beet Salad');
    await page.getByLabel('Ingredients').fill('beets');
    await page.getByLabel('Instructions').fill('Roast.');
    await page.getByRole('button', { name: 'Save Recipe' }).click();
    await page.getByTestId('recipe-title').waitFor();
    await expect.poll(listed(browser)).toEqual(['Beet Salad', 'Leek Soup', 'Plain Cake']);

    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Orange Salad');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByTestId('recipe-title').filter({ hasText: 'Orange Salad' }).waitFor();
    await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Orange Salad', 'Plain Cake']);

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(/\/recipes$/);
    await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Plain Cake']);

    await tab(screen, 'Shopping List');
    await browser.waitForURL(/\/shopping$/);
    await recipe('tea', 'Mint Tea');
    await tab(screen, 'Library');
    await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Mint Tea', 'Plain Cake']);
  } finally {
    await katina.browser.close();
  }
});

test('the list, import, review, recipe, shopping and icons-to-make screens ask the server for the recipes once, and a recipe just kept is already kept', { tags: ['household'] }, async ({ browser, screen }) => {
  // Each time the app starts listening to the recipe collection, it says so in what it sends.
  let asked = 0;
  await browser.route(/google\.firestore\.v1\.Firestore\/Listen\/channel/, async route => {
    const sent = decodeURIComponent((route.request.postData ?? '').replaceAll('+', ' '));
    asked += sent.split('"collectionId":"recipes"').length - 1;
    await route.fallback();
  });
  await signIn(browser, TODD);
  await expect(rows(browser)).toHaveCount(2);

  const importText = async () => {
    await screen.getByRole('link', { name: 'Import', exact: true }).first().click();
    await screen.getByLabel(BOX).fill(TEXT);
    await screen.getByRole('button', { name: 'Read recipe' }).click();
    await readingSettled(browser);
    await screen.getByRole('button', { name: 'Keep', exact: true }).click();
  };
  await importText();
  await expect(screen.getByTestId('recipe-title')).toHaveText('Lantern Loaf');
  // At once, with no reload: the check before Keep knows the recipe this device just kept.
  await importText();
  await expect(screen.getByRole('button', { name: 'Keep this one too' })).toBeVisible();

  await tab(screen, 'Library');
  await expect.poll(listed(browser)).toEqual(['Lantern Loaf', 'Leek Soup', 'Plain Cake']);
  await rows(browser).getByRole('link', { name: 'Leek Soup' }).click();
  await expect(screen.getByTestId('recipe-title')).toHaveText('Leek Soup');
  await tab(screen, 'Shopping List');
  await expect(screen.getByLabel('Add an item')).toBeVisible();
  await screen.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await screen.getByRole('link', { name: 'Icons to make' }).click();
  await browser.waitForURL(/\/icons-todo$/);
  await expect(screen.getByRole('heading', { name: 'Icons to make' })).toBeVisible();
  await expect(screen.getByText('Loading recipe archive...')).toHaveCount(0);
  await tab(screen, 'Library');
  await expect(rows(browser)).toHaveCount(3);
  expect(asked).toBe(1);
});

test('a refused list says so, is never an empty one, keeps what it showed, and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await signIn(browser, TODD);
  await expect(rows(browser)).toHaveCount(2);
  try {
    await publishRules(REFUSING);
    await app.open('/recipes');
    await expect(screen.getByRole('alert').filter({ hasText: UNREACHABLE })).toBeVisible();
    await expect(rows(browser)).toHaveCount(0);
    await expect(browser.locator('main')).not.toContainText('Your library is empty.');
    await expect.poll(() => loads(events)).toEqual([{ action: 'load', outcome: 'failed', code: 'permission-denied' }]);
  } finally {
    await publishRules(RULES);
  }
  // The next load starts a new listener.
  await tab(screen, 'Shopping List');
  await browser.waitForURL(/\/shopping$/);
  await tab(screen, 'Library');
  await expect(rows(browser)).toHaveCount(2);
  await expect(screen.getByRole('alert').filter({ hasText: UNREACHABLE })).toHaveCount(0);

  // Refused while the list is open: what it showed stays, under the error.
  try {
    await publishRules(REFUSING);
    // The emulator looks at the rules again for an open listener when something changes.
    await recipe('tea', 'Mint Tea');
    await expect(screen.getByRole('alert').filter({ hasText: UNREACHABLE })).toBeVisible();
    await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Plain Cake']);
    await expect.poll(() => loads(events).length).toBe(2);
  } finally {
    await publishRules(RULES);
  }
});

test('with the phone unable to reach the library, the saved recipes still open, and a drop this long is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await signIn(browser, TODD);
  await expect(rows(browser)).toHaveCount(2);
  const database = new RegExp(`^${firestoreOrigin()}/google\\.firestore`);
  await browser.route(database, route => route.abort());
  await app.open('/recipes');
  await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Plain Cake']);
  await rows(browser).getByRole('link', { name: 'Plain Cake' }).click();
  await expect(screen.getByTestId('recipe-title')).toHaveText('Plain Cake');
  expect(loads(events)).toEqual([]);

  await new Promise(done => setTimeout(done, LONG_DROP_MS + 2000));
  await browser.unroute(database);
  await expect.poll(() => loads(events).map(event => `${event.outcome} ${event.code} ${event.count >= LONG_DROP_MS / 1000}`), { timeout: 90_000 })
    .toEqual(['failed dropped true']);
});
