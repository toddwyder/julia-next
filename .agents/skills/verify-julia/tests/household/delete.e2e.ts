import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { KATINA, RULES, TODD, firestoreDocuments, publishRules, recordRecipeEvents, resetHousehold, rows, signIn, signOut, storedRecipes, signInThroughPopup } from './household';

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

test.beforeEach(resetHousehold);

/** A kept recipe, written past the rules. */
async function recipe(id: string, title: string, ingredients: string) {
  const fields = Object.fromEntries(Object.entries({ id, title, ingredients, steps: 'Cook.', createdAt: '2026-12-28T00:00:00.000Z' })
    .map(([key, stringValue]) => [key, { stringValue }]));
  const response = await fetch(`${firestoreDocuments()}/recipes/${id}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
}

const seed = async () => {
  await recipe('soup', 'Leek Soup', '2 leeks\nstock');
  await recipe('cake', 'Plain Cake', 'flour');
};

const kept = async () => (await storedRecipes()).map(({ fields }) => fields.title.stringValue).sort();

async function shoppingList(): Promise<string[]> {
  const response = await fetch(`${firestoreDocuments()}/shopping?pageSize=100`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  return ((await response.json()).documents ?? []).map(({ fields }) => `${fields.name.stringValue} (${fields.recipe?.stringValue ?? ''})`).sort();
}

const question = browser => browser.locator('dialog[open]');
const deletes = events => events.filter(event => event.action === 'delete');

test('Delete asks by name, Cancel keeps the recipe, and confirming removes it for the household while its shopping items stay', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signInThroughPopup(browser, TODD);
  await seed();
  const events = await recordRecipeEvents(browser);

  await app.open('/recipes/soup');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await screen.getByRole('button', { name: 'Add 2 items' }).click();
  await expect.poll(async () => (await shoppingList()).length).toBe(2);
  const listed = await shoppingList();

  await app.open('/recipes/soup');
  await screen.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(question(browser)).toContainText('Delete “Leek Soup”?');
  await app.screenshot('delete-asks-phone');
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect(question(browser)).toHaveCount(0);
  await expect(screen.getByTestId('recipe-title')).toContainText('Leek Soup');
  expect(await kept()).toEqual(['Leek Soup', 'Plain Cake']);
  expect(deletes(events)).toEqual([]);

  await screen.getByRole('button', { name: 'Delete', exact: true }).click();
  await screen.getByRole('button', { name: 'Delete recipe' }).click();
  await browser.waitForURL(/\/recipes$/);
  await expect(rows(browser)).toHaveCount(1);
  await expect(rows(browser).first()).toContainText('Plain Cake');
  expect(await kept()).toEqual(['Plain Cake']);
  await expect.poll(() => deletes(events)).toEqual([{ action: 'delete', outcome: 'ok' }]);
  await app.screenshot('delete-gone-phone');

  await screen.getByRole('searchbox', { name: 'Search your collection' }).fill('leek');
  await expect(rows(browser)).toHaveCount(0);
  await browser.reload();
  await expect(rows(browser)).toHaveCount(1);
  await app.open('/recipes/soup');
  await expect(screen.getByText('This recipe is not in the household library.')).toBeVisible();

  await app.open('/shopping');
  await expect(browser.locator('main label:has-text("stock")')).toBeVisible();
  expect(await shoppingList()).toEqual(listed);
  await screen.getByRole('button', { name: 'Recipes for stock' }).click();
  await expect(browser.locator('main')).toContainText('Leek Soup');

  await app.open('/recipes');
  await signOut(browser);
  await signInThroughPopup(browser, KATINA);
  await expect(rows(browser)).toHaveCount(1);
  await expect(rows(browser).first()).toContainText('Plain Cake');
});

test('a delete that is refused or has no connection says so, keeps the recipe, and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(DESKTOP);
  await signIn(browser, TODD);
  await seed();
  const events = await recordRecipeEvents(browser);
  const failed = screen.getByRole('alert').filter({ hasText: 'Julia could not delete this recipe.' });

  await app.open('/recipes/soup');
  await screen.getByRole('button', { name: 'Delete', exact: true }).click();
  await publishRules(RULES.replace('allow read, delete: if isHousehold();\n      allow create: if isHousehold() && isCompleteRecipe(id);', 'allow read: if isHousehold();\n      allow create: if isHousehold() && isCompleteRecipe(id);'));
  try {
    await screen.getByRole('button', { name: 'Delete recipe' }).click();
    await expect(failed).toBeVisible();
    await expect.poll(() => deletes(events).map(event => `${event.outcome} ${event.code}`)).toContain('failed permission-denied');
    await app.screenshot('delete-refused-desktop');
  } finally {
    await publishRules(RULES);
  }
  expect(await kept()).toEqual(['Leek Soup', 'Plain Cake']);

  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Delete recipe' }).click();
  await expect(failed).toBeVisible({ timeout: 60_000 });
  await browser.setNetwork('online');
  await expect.poll(() => deletes(events).map(event => event.code), { timeout: 60_000 }).toContain('unavailable');
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect(screen.getByTestId('recipe-title')).toContainText('Leek Soup');
  // Nothing was queued: once back online the recipe is still there.
  await browser.reload();
  await expect(screen.getByTestId('recipe-title')).toContainText('Leek Soup');
  expect(await kept()).toEqual(['Leek Soup', 'Plain Cake']);
});
