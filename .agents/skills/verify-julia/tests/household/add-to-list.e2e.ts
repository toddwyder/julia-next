import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { RULES, TODD, firestoreDocuments, firestoreOrigin, publishRules, recordRecipeEvents, resetHousehold, signIn } from './household';

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const PHONE = { width: 390, height: 844 };

test.beforeEach(resetHousehold);

const encoded = (value: unknown): object => {
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encoded) } };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  return { mapValue: { fields: fieldsOf(value as object) } };
};
const fieldsOf = (value: object) => Object.fromEntries(Object.entries(value).map(([key, held]) => [key, encoded(held)]));

/** A kept recipe that Julia has read, written past the rules. Each line is [quantity, unit, name]. */
async function recipe(id: string, title: string, lines: [number | null, string | null, string][]) {
  const text = lines.map(([quantity, unit, name]) => [quantity, unit, name].filter(part => part !== null).join(' '));
  const reading = { version: 1, steps: [{ line: 0, uses: [] }], ingredients: lines.map(([quantity, unit, name], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null })) };
  const fields = fieldsOf({ id, title, ingredients: text.join('\n'), steps: 'Cook.', createdAt: '2026-12-28T00:00:00.000Z', yield: '2 servings', reading });
  const response = await fetch(`${firestoreDocuments()}/recipes/${id}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
}

/** The shopping list as the household's database holds it. */
async function stored(): Promise<string[]> {
  const response = await fetch(`${firestoreDocuments()}/shopping?pageSize=100`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  return ((await response.json()).documents ?? []).map(({ fields }) => `${fields.name.stringValue}: ${fields.amount?.stringValue ?? ''} (${fields.recipe?.stringValue ?? ''})`).sort();
}

const seed = async () => {
  await recipe('soup', 'Soup', [[1, 'cup', 'milk'], [1, 'teaspoon', 'salt'], [2, null, 'carrot'], [1, 'cup', 'butter']]);
  await recipe('cake', 'Cake', [[8, 'tablespoons', 'milk'], [4, 'oz', 'butter']]);
};
const checklist = browser => browser.locator('dialog[open]');
const lines = browser => browser.evaluate(() => [...document.querySelectorAll('dialog[open] ul[aria-label="What will be added"] > li input')]
  .map(input => `${(input as HTMLInputElement).checked ? 'x' : '-'} ${input.getAttribute('aria-label')}`));

test('a recipe goes on the list through a checklist: its servings, staples unticked, combined where units fit', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();

  await app.open('/settings');
  await screen.getByRole('link', { name: 'Pantry staples' }).click();
  await screen.getByLabel('Add a staple').fill('Salt');
  await screen.getByRole('button', { name: 'Add', exact: true }).click();
  await screen.getByLabel('Add a staple').fill('Pepper');
  await screen.getByRole('button', { name: 'Add', exact: true }).click();
  await screen.getByRole('button', { name: 'Remove Pepper' }).click();
  await expect(browser.locator('ul[aria-label="Pantry staples"] li')).toHaveCount(1);
  await app.screenshot('pantry-staples');

  await app.open('/recipes/soup');
  await screen.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await expect(screen.getByRole('button', { name: 'Add 3 items' })).toBeEnabled();
  expect(await lines(browser)).toEqual(['x milk, 2 cups', '- salt, 2 teaspoons', 'x carrots, 4', 'x butter, 2 cups']);
  // Nothing has reached the list yet.
  expect(await stored()).toEqual([]);
  await screen.getByRole('checkbox', { name: 'carrots, 4' }).click();
  await app.screenshot('checklist-first');
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toContainText('2 items added.');
  await expect.poll(stored).toEqual(['butter: 2 cups (Soup)', 'milk: 2 cups (Soup)']);

  await app.open('/recipes/cake');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await expect(checklist(browser)).toContainText('2 cups already on the list, makes 2½ cups');
  await browser.locator('dialog[open] button:has-text("milk")').click();
  await expect(checklist(browser)).toContainText('Soup: 2 cups');
  await expect(checklist(browser)).toContainText('Cake: 8 tablespoons');
  await app.screenshot('checklist-sources');
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect.poll(async () => (await stored()).length).toBe(4);

  await app.open('/shopping');
  // Cups and tablespoons add up; a cup of butter and four ounces of it do not.
  await expect(browser.locator('main label:has-text("milk")')).toContainText('2½ cups');
  await expect(browser.locator('main label:has-text("butter")')).toHaveCount(2);
  await screen.getByRole('button', { name: 'Recipes for milk' }).click();
  await expect(browser.locator('main')).toContainText('Cake: 8 tablespoons');
  await app.screenshot('list-combined');
  // One tick takes the whole row, both recipes' share of it.
  await screen.getByRole('checkbox', { name: /milk/ }).click();
  await screen.getByRole('button', { name: 'Undo ticking milk' }).click();
  await expect(screen.getByRole('checkbox', { name: /milk/ })).not.toBeChecked();
});

/**
 * Taps the checklist's Add button and, in the same instant, leaves. A blank page takes over at
 * once, as closing the tab does; a page from the server would give this one time to finish.
 */
const addAndLeave = browser => browser.evaluate(() => {
  [...document.querySelectorAll('dialog[open] button')].find(button => /^Add \d/.test(button.textContent ?? ''))!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  location.assign('about:blank');
});

test('a cook who leaves the page the moment they tap Add finds every ticked item on the list', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();
  await app.open('/recipes/soup');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await expect(screen.getByRole('button', { name: 'Add 4 items' })).toBeEnabled();
  await addAndLeave(browser);
  await expect.poll(() => browser.evaluate(() => location.href)).toBe('about:blank');
  await app.open('/shopping');
  await expect.poll(stored).toEqual(['butter: 1 cup (Soup)', 'carrots: 2 (Soup)', 'milk: 1 cup (Soup)', 'salt: 1 teaspoon (Soup)']);
  await expect(browser.locator('main label:has-text("carrots")')).toBeVisible();
});

test('with no signal an add is kept without a problem, even if the cook leaves at once, and arrives with the signal', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();
  const openChecklist = async (id: string, count: number) => {
    await app.open(`/recipes/${id}`);
    await screen.getByRole('button', { name: 'Add to shopping list' }).click();
    await expect(screen.getByRole('button', { name: `Add ${count} items` })).toBeEnabled();
  };
  // Visited first, so the phone has both pages' data and code once the signal goes.
  await openChecklist('cake', 2);
  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toContainText('2 items added.');
  await expect(checklist(browser)).toHaveCount(0);
  await expect(screen.getByRole('alert').filter({ hasText: 'could not' })).toHaveCount(0);
  expect(await stored()).toEqual([]);
  await browser.setNetwork('online');
  await expect.poll(stored).toEqual(['butter: 4 oz (Cake)', 'milk: 8 tablespoons (Cake)']);

  await openChecklist('soup', 4);
  await browser.setNetwork('offline');
  await addAndLeave(browser);
  await expect.poll(() => browser.evaluate(() => location.href)).toBe('about:blank');
  await browser.setNetwork('online');
  await app.open('/shopping');
  await expect.poll(async () => (await stored()).filter(item => item.endsWith('(Soup)')).length).toBe(4);
});

/** From here on this page's browser refuses to keep the note of an unsent change, as with full storage. */
const refuseNotes = browser => browser.evaluate(() => {
  const write = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key: string, value: string) {
    if (key === 'julia.unsent-shopping.v1') throw new DOMException('full', 'QuotaExceededError');
    write.call(this, key, value);
  };
});

test('a browser that will not keep the note of an add reports it once a tap, while the write is still to come', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();
  const events = await recordRecipeEvents(browser);
  const reports = () => events.filter(event => event.action === 'shopping-add');
  const report = { action: 'shopping-add', outcome: 'failed', code: 'not-kept' };
  await app.open('/recipes/cake');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await expect(screen.getByRole('button', { name: 'Add 2 items' })).toBeEnabled();
  await refuseNotes(browser);
  // The database is out of reach and the app is not, so the report can only be ahead of the write.
  const database = new RegExp(firestoreOrigin().replaceAll('.', '\\.'));
  await browser.route(database, route => route.abort());
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toContainText('2 items added.');
  await expect(screen.getByRole('alert').filter({ hasText: 'could not' })).toHaveCount(0);
  await expect.poll(reports).toEqual([report]);
  expect(await stored()).toEqual([]);
  await browser.unroute(database);
  await expect.poll(stored, { timeout: 60_000 }).toEqual(['butter: 4 oz (Cake)', 'milk: 8 tablespoons (Cake)']);

  // A later tap is told again, even by a cook who leaves at once.
  await app.open('/recipes/soup');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await expect(screen.getByRole('button', { name: /Add \d items/ })).toBeEnabled();
  await refuseNotes(browser);
  await addAndLeave(browser);
  await expect.poll(reports).toEqual([report, report]);
  console.log('posted to /api/recipe-events:', JSON.stringify(reports()));
});

test('a refused add is said on the screen and reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();
  const events = await recordRecipeEvents(browser);
  await publishRules(RULES.replace('allow create: if isHousehold() && isItem(id);', 'allow create: if false;'));
  try {
    await app.open('/recipes/cake');
    await screen.getByRole('button', { name: 'Add to shopping list' }).click();
    await screen.getByRole('button', { name: 'Add 2 items' }).click();
    await expect(screen.getByRole('alert').filter({ hasText: 'Julia could not add those to the list.' })).toBeVisible();
    await expect.poll(() => events.filter(event => event.action === 'shopping-add').map(event => event.code)).toContain('permission-denied');
    // The checklist is back to try again, and nothing claims they were added.
    await expect(screen.getByRole('button', { name: 'Add 2 items' })).toBeEnabled();
    await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toHaveCount(0);
    await app.screenshot('add-refused');
  } finally {
    await publishRules(RULES);
  }
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toContainText('2 items added.');
  await expect.poll(stored).toEqual(['butter: 4 oz (Cake)', 'milk: 8 tablespoons (Cake)']);
});

const staples = async (): Promise<string[]> => {
  const response = await fetch(`${firestoreDocuments()}/staples?pageSize=100`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  return ((await response.json()).documents ?? []).map(({ fields }) => fields.name.stringValue).sort();
};

test('the pantry icon on a line makes it a staple at once, and takes it out again', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await recipe('shortbread', 'Shortbread', [[null, null, 'table salt'], [1, 'cup', 'butter']]);
  await recipe('cookies', 'Cookies', [[1, 'teaspoon', 'table salt'], [1, 'cup', 'milk']]);
  const open = async (id: string) => {
    await app.open(`/recipes/${id}`);
    await screen.getByRole('button', { name: 'Add to shopping list' }).click();
    await expect(screen.getByRole('button', { name: /Add \d items?/ })).toBeEnabled();
  };

  await open('shortbread');
  expect(await lines(browser)).toEqual(['x table salt', 'x butter, 1 cup']);
  await screen.getByRole('button', { name: 'Add table salt to pantry' }).click();
  await expect(screen.getByRole('button', { name: 'Remove table salt from pantry' })).toBeVisible();
  await expect.poll(() => lines(browser)).toEqual(['- table salt', 'x butter, 1 cup']);
  await expect(checklist(browser)).toContainText('Pantry staple');
  await app.screenshot('pantry-icon-tapped');
  // Cancelling keeps what the icon changed.
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(staples).toEqual(['table salt']);

  await open('cookies');
  expect(await lines(browser)).toEqual(['- table salt, 1 teaspoon', 'x milk, 1 cup']);
  await expect(checklist(browser)).toContainText('Pantry staple');
  await expect(screen.getByRole('button', { name: 'Remove table salt from pantry' })).toBeVisible();
  await app.screenshot('pantry-icon-next-recipe');

  await app.open('/settings/staples');
  await expect(browser.locator('ul[aria-label="Pantry staples"]')).toContainText('table salt');
  await app.screenshot('pantry-icon-in-settings');

  await open('cookies');
  // A line unticked by hand first still ends ticked or unticked as the icon says.
  await screen.getByRole('checkbox', { name: 'milk, 1 cup' }).click();
  await screen.getByRole('button', { name: 'Add milk to pantry' }).click();
  await expect.poll(() => lines(browser)).toEqual(['- table salt, 1 teaspoon', '- milk, 1 cup']);
  await screen.getByRole('button', { name: 'Remove table salt from pantry' }).click();
  await expect.poll(() => lines(browser)).toEqual(['x table salt, 1 teaspoon', '- milk, 1 cup']);
  await expect.poll(staples).toEqual(['milk']);
});

test('a refused pantry change is said on the screen and reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await seed();
  const events = await recordRecipeEvents(browser);
  const rules = RULES.replace('allow create: if isHousehold() && isStaple(id);', 'allow create: if false;');
  expect(rules).not.toEqual(RULES);
  await publishRules(rules);
  try {
    await app.open('/recipes/cake');
    await screen.getByRole('button', { name: 'Add to shopping list' }).click();
    await screen.getByRole('button', { name: 'Add milk to pantry' }).click();
    await expect(screen.getByRole('alert').filter({ hasText: 'Julia could not save that pantry change.' })).toBeVisible();
    await expect.poll(() => events.filter(event => event.action === 'shopping-staples').map(event => event.code)).toContain('permission-denied');
    await app.screenshot('pantry-change-refused');
  } finally {
    await publishRules(RULES);
  }
});
