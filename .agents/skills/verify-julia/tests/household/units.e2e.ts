import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { keep, review } from '../decisions/library';
import { TODD, resetHousehold, signIn } from './household';

// A recipe with no reading: the stand-in does not know it, so only its
// ingredient lines convert.
const PIE = {
  title: 'Lantern Pie',
  ingredients: '2 eggs\n2 cloves garlic\n3 slices bacon\n1 cup milk\n8 oz cheese\n500 g flour',
  steps: 'Heat the oven to 350°F.\nBake for 40 minutes.',
};

test.beforeEach(resetHousehold);

test('lines convert, counted things stay, and oven heat is said beside the unchanged step', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, PIE);
  await keep(browser, screen);
  await browser.reload();
  const units = screen.getByRole('group', { name: 'Units' });
  const list = screen.getByTestId('recipe-ingredients');
  await units.getByRole('button', { name: 'Metric' }).click();
  for (const shown of ['2 eggs', '2 cloves garlic', '3 slices bacon', 'about 245 g milk', '227 g cheese', '500 g flour'])
    await expect(list).toContainText(shown);
  await expect(browser.locator('p:has-text("350°F is 175°C.")')).toBeVisible();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect(browser.locator('section[aria-label="Step 1"] > p').first()).toHaveText('Heat the oven to 350°F.');
  await expect(browser.locator('p:has-text("Amounts are in metric units.")')).toContainText('350°F is 175°C.');
  await screen.getByRole('button', { name: 'Exit cooking' }).click();
  await units.getByRole('button', { name: 'Imperial' }).click();
  for (const shown of ['1 cup milk', '8 oz cheese', '1 lb 1½ oz flour', '2 cloves garlic'])
    await expect(list).toContainText(shown);
  await units.getByRole('button', { name: 'As written' }).click();
  await expect(list).toContainText('500 g flour');
});
