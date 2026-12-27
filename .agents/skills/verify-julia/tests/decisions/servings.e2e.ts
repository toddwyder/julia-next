import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { storedRecipes } from '../household/household';
import { cookedSteps, emptyLibrary, enter, keep, review } from './library';

test.beforeEach(emptyLibrary);

/** The one recipe as the library holds it. */
const stored = browser => process.env.JULIA_VERIFY_DEMO === '1'
  ? browser.evaluate(() => localStorage.getItem('julia.practice-library.v1'))
  : storedRecipes().then(JSON.stringify);

const amounts = browser => browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients"] li strong')].map(amount => amount.textContent));

test('On a recipe I can change the number of servings, or pick double or half, and every amount in the ingredients and in cook mode changes to match, in sensible fractions. The saved recipe itself doesn\'t change.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport({ width: 390, height: 844 });
  await enter(browser);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await screen.getByLabel('Serves or makes').fill('4 servings');
  await keep(browser, screen);
  await browser.reload();
  await expect(screen.getByTestId('recipe-title')).toContainText(SAMPLE_RECIPE.title);
  const before = await stored(browser);
  const original = ['1 cup', '½ cup', '2 teaspoons', '2 cups', '¼ teaspoon'];
  expect(await amounts(browser)).toEqual(original);

  const servings = screen.getByRole('group', { name: 'Servings' });
  await servings.getByRole('button', { name: 'More servings' }).click();
  await servings.getByRole('button', { name: 'More servings' }).click();
  await expect(servings).toContainText('Servings: 6');
  expect(await amounts(browser)).toEqual(['1½ cups', '¾ cup', '1 tablespoon', '3 cups', '½ teaspoon']);
  await servings.getByRole('button', { name: 'Fewer servings' }).click();
  await expect(servings).toContainText('Servings: 5');
  await servings.getByRole('button', { name: 'Half' }).click();
  await expect(servings).toContainText('Servings: 2');
  expect(await amounts(browser)).toEqual(['½ cup', '¼ cup', '1 teaspoon', '1 cup', '⅛ teaspoon']);
  await servings.getByRole('button', { name: 'Original' }).click();
  expect(await amounts(browser)).toEqual(original);
  await servings.getByRole('button', { name: 'Double' }).click();
  await expect(servings).toContainText('Servings: 8');
  expect(await amounts(browser)).toEqual(['2 cups', '1 cup', '1 tablespoon + 1 teaspoon', '4 cups', '½ teaspoon']);
  // Nothing overflows a phone.
  expect(await browser.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await app.screenshot('servings-doubled');

  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const [first, second] = await cookedSteps(browser, screen, 2);
  expect(first).toEqual({
    says: 'Beat 2 cups butter with half the sugar (½ cup) until pale.',
    uses: ['2 cups butter, unsalted, softened', '½ cup sugar'],
  });
  expect(second.says).toBe('Mix in 1 tablespoon + 1 teaspoon lemon zest, then stir in 4 cups flour and ½ teaspoon salt to make a soft dough.');
  await app.screenshot('servings-cook-doubled');

  expect(await stored(browser)).toBe(before);
  await browser.reload();
  await expect(screen.getByTestId('recipe-title')).toContainText(SAMPLE_RECIPE.title);
  expect(await amounts(browser)).toEqual(original);
});
