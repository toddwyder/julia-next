// The recipe index (JUL-527, lib/recipe-index.ts): once a device has the library, opening it again
// never asks for the whole collection, and what the other member adds, edits or deletes is still
// right at the next opening.
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { chromium } from 'playwright';

import { KATINA, RULES, TODD, firestoreDocuments, firestoreOrigin, publishRules, recordRecipeEvents, resetHousehold, rows, signIn, signInThroughPopup } from './household';

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const SEEDS = [['cake', 'Plain Cake'], ['soup', 'Leek Soup'], ['tea', 'Mint Tea']];

/** Three kept recipes with their index entries, written past the rules as a restore writes them. */
async function seed() {
  const name = (path: string) => `${firestoreDocuments().split('/v1/')[1]}/${path}`;
  const writes = SEEDS.map(([id, title]) => ({ update: { name: name(`recipes/${id}`), fields: Object.fromEntries(Object.entries(
    { id, title, ingredients: 'flour', steps: 'Cook.', createdAt: '2026-12-28T00:00:00.000Z' }).map(([key, stringValue]) => [key, { stringValue }])) } }));
  const index = { update: { name: name('recipeIndex/all'), fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: SEEDS.map(([id]) => ({ fieldPath: `v.${id}`, setToServerValue: 'REQUEST_TIME' })) };
  const response = await fetch(`${firestoreDocuments()}:commit`, { method: 'POST', headers: OWNER, body: JSON.stringify({ writes: [...writes, index] }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
}

test.beforeEach(async () => {
  await resetHousehold();
  await seed();
});

/** The recipe titles the list shows, sorted. */
const listed = browser => () => browser.evaluate(() => [...document.querySelectorAll('ul[aria-label="Recipes"] li a')].map(link => link.textContent).sort());
// The development server runs an effect twice, so one opening may be told twice.
const loads = events => [...new Set(events.filter(event => event.action === 'load').map(({ outcome, code, count }) => `${outcome} ${code} ${count ?? ''}`.trim()))];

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

test('a reload asks for what changed and never the whole library, and the other member’s add, edit and delete are right', { tags: ['household'] }, async ({ app, browser, screen }) => {
  // Only the query for the whole collection is ordered by createdAt.
  let whole = 0;
  await browser.route(/google\.firestore\.v1\.Firestore\/Listen\/channel/, async route => {
    whole += decodeURIComponent((route.request.postData ?? '').replaceAll('+', ' ')).split('"fieldPath":"createdAt"').length - 1;
    await route.fallback();
  });
  const events = await recordRecipeEvents(browser);
  await signInThroughPopup(browser, TODD);
  await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Mint Tea', 'Plain Cake']);
  // The first opening on this device reads everything, which also shows the count above sees it.
  expect(whole).toBeGreaterThan(0);
  await expect.poll(() => loads(events)).toEqual(['ok full/first 3']);
  const origin = new URL(await browser.url()).origin;
  const katina = await katinasBrowser(origin);
  const reload = async (titles: string[], count: number) => {
    whole = 0;
    events.length = 0;
    await app.open('/recipes');
    await expect.poll(listed(browser)).toEqual(titles);
    await expect.poll(() => loads(events)).toEqual([`ok changed ${count}`]);
    expect(whole).toBe(0);
  };
  try {
    const { page } = katina;
    await reload(['Leek Soup', 'Mint Tea', 'Plain Cake'], 0);

    await page.getByRole('link', { name: 'Add recipe' }).first().click();
    await page.getByLabel('Recipe Title').fill('Beet Salad');
    await page.getByLabel('Ingredients').fill('beets');
    await page.getByLabel('Instructions').fill('Roast.');
    await page.getByRole('button', { name: 'Save Recipe' }).click();
    await page.getByTestId('recipe-title').waitFor();
    await reload(['Beet Salad', 'Leek Soup', 'Mint Tea', 'Plain Cake'], 1);

    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Orange Salad');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByTestId('recipe-title').filter({ hasText: 'Orange Salad' }).waitFor();
    await reload(['Leek Soup', 'Mint Tea', 'Orange Salad', 'Plain Cake'], 1);

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(/\/recipes$/);
    await reload(['Leek Soup', 'Mint Tea', 'Plain Cake'], 0);
    await screen.getByLabel('Search your collection').fill('leek');
    await expect(rows(browser)).toHaveCount(1);
  } finally {
    await katina.browser.close();
  }
});

test('where the index is refused, the list is read as before and the refusal is reported', { tags: ['household'] }, async ({ browser }) => {
  const refusing = RULES.replace('match /recipeIndex/{id} {\n      allow get: if isHousehold();', 'match /recipeIndex/{id} {\n      allow get: if false;');
  expect(refusing).not.toBe(RULES);
  const events = await recordRecipeEvents(browser);
  try {
    await publishRules(refusing);
    await signIn(browser, TODD);
    await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Mint Tea', 'Plain Cake']);
    await expect.poll(() => loads(events)).toEqual(['failed index/permission-denied']);
  } finally {
    await publishRules(RULES);
  }
});

test('with the library out of reach, a reload shows what the device holds, as before', { tags: ['household'] }, async ({ app, browser }) => {
  const events = await recordRecipeEvents(browser);
  await signIn(browser, TODD);
  await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Mint Tea', 'Plain Cake']);
  await browser.route(new RegExp(`^${firestoreOrigin()}/`), route => route.abort());
  events.length = 0;
  const from = Date.now();
  await app.open('/recipes');
  await expect.poll(listed(browser)).toEqual(['Leek Soup', 'Mint Tea', 'Plain Cake']);
  console.log(`listed with the library out of reach after ${Date.now() - from} ms`);
  expect(loads(events)).toEqual([]);
});
