import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE, TOFFEE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { cookedSteps, emptyLibrary, enter, keep, keepAndCook, review } from './library';

test.beforeEach(emptyLibrary);

test('Amounts go in front of the ingredient: 1 cup flour, not flour (1 cup).', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await review(app, screen, TOFFEE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keep(browser, screen);
  await browser.reload();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('flour');
  expect(await browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients"] li > span')].map(row => row.textContent))).toEqual([
    '⅓ cup dark brown sugar, packed',
    '6 tablespoons butter, softened',
    '1 cup flour, all-purpose',
    '1 teaspoon baking soda',
    '2 tablespoons olive oil, extra-virgin',
  ]);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  expect((await cookedSteps(browser, screen, 3)).map(step => step.says)).toEqual([
    'Beat 6 tablespoons butter and ⅓ cup brown sugar on medium-high speed.',
    'Whisk 1 cup all-purpose flour with 1 teaspoon baking soda.',
    'Pour in 2 tablespoons olive oil.',
  ]);
});

test('A step that gives no amount shows none.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keepAndCook(browser, screen);
  const [, , dusting, sticky] = await cookedSteps(browser, screen, 4);
  expect([dusting, sticky]).toEqual([
    { says: 'Lightly dust the surface with flour and roll the dough out.', uses: ['flour'] },
    { says: 'Add more flour if the dough is sticky.', uses: ['flour'] },
  ]);
  await app.screenshot('cook-measures-reading');
});
