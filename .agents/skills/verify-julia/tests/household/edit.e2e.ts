import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { KATINA, TODD, resetHousehold, signIn, signOut, storedRecipes } from './household';

test.beforeEach(resetHousehold);

const title = screen => screen.getByTestId('recipe-title');

test('a change one member has not saved is invisible to the other, and either may save one', { tags: ['household'] }, async ({ browser, screen }) => {
  await signIn(browser, TODD);
  await browser.goto('/recipes/new');
  await screen.getByLabel('Recipe Title').fill('Plain Toast');
  await browser.locator('textarea[name="ingredients"]').fill('2 slices bread\nbutter');
  await browser.locator('textarea[name="steps"]').fill('Toast the bread.\nButter it.');
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await expect(title(screen)).toContainText('Plain Toast');
  const kept = (await storedRecipes())[0];

  // Todd types and does not save. What Katina reads is the stored recipe, still whole.
  await screen.getByRole('link', { name: 'Edit' }).click();
  await screen.getByLabel('Title').fill('Half typed');
  await screen.getByLabel('Ingredient 1').fill('');
  expect((await storedRecipes())[0]).toEqual(kept);
  await screen.getByLabel('Title').fill('Buttered Toast');
  await screen.getByLabel('Ingredient 1').fill('3 slices bread');
  await screen.getByRole('button', { name: 'Save' }).click();
  await expect(title(screen)).toContainText('Buttered Toast');

  await screen.getByRole('link', { name: 'Library' }).first().click();
  await signOut(browser);
  await signIn(browser, KATINA);
  await browser.locator('a:has-text("Buttered Toast")').first().click();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('3 slices bread');
  await screen.getByRole('link', { name: 'Edit' }).click();
  await screen.getByLabel('Step 2', { exact: true }).fill('Butter it generously.');
  await screen.getByRole('button', { name: 'Save' }).click();
  await expect(screen.getByTestId('recipe-steps')).toContainText('Butter it generously.');
  const [after] = await storedRecipes();
  expect(after.fields.createdAt).toEqual(kept.fields.createdAt);
});
