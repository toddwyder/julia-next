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

test('I can switch between metric and imperial. Amounts convert with sensible rounding, and things that don\'t convert (2 cloves, 3 slices) stay. Julia remembers my choice, and the saved recipe doesn\'t change.', { tags: ['household'] }, async ({ app, browser, screen }) => {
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

  const units = screen.getByRole('group', { name: 'Units' });
  await units.getByRole('button', { name: 'Metric' }).click();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('about 225 g');
  expect(await amounts(browser)).toEqual(['about 225 g', 'about 100 g', '10 ml', 'about 250 g', '1 ml']);
  // Nothing overflows a phone.
  expect(await browser.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await app.screenshot('units-metric');

  // With double the servings too.
  await screen.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
  expect(await amounts(browser)).toEqual(['about 455 g', 'about 200 g', '20 ml', 'about 500 g', '2 ml']);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const [first] = await cookedSteps(browser, screen, 2);
  expect(first).toEqual({
    says: 'Beat about 455 g butter with half the sugar (about 100 g) until pale.',
    uses: ['about 455 g butter, unsalted, softened', 'about 100 g sugar'],
  });
  await app.screenshot('units-cook-metric-doubled');

  // Remembered after a reload, and the recipe as saved is untouched.
  await browser.reload();
  await expect(screen.getByTestId('recipe-title')).toContainText(SAMPLE_RECIPE.title);
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('about 225 g');
  await expect(units.getByRole('button', { name: 'Metric' })).toHaveAttribute('aria-pressed', 'true');
  await units.getByRole('button', { name: 'Imperial' }).click();
  expect(await amounts(browser)).toEqual(original);
  expect(await stored(browser)).toBe(before);
});
