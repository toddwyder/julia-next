import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { RULES, TODD, firestoreDocuments, publishRules, recordRecipeEvents, resetHousehold, signIn } from './household';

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
    await app.screenshot('add-refused');
  } finally {
    await publishRules(RULES);
  }
});
