import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BANANA_RECIPE, SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { cookedSteps, keepAndCook, review } from '../decisions/library';
import { TODD, readingSettled, resetHousehold, signIn, storedRecipes } from './household';

// The measures a cook sees on each step, followed the whole way: paste, review,
// Keep, a full reload of the kept recipe, Start cooking. Every step is read in
// full, so a measure that goes missing or is made up fails here.
const PLAIN = { title: 'Lantern Loaf', ingredients: '3 cups flour\n1 teaspoon salt', steps: 'Knead the flour and salt.\nRest the dough until doubled.' };

test.beforeEach(resetHousehold);

test('an either/or and a counted ingredient get their measures in front', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, BANANA_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keepAndCook(browser, screen);
  expect(await cookedSteps(browser, screen, 2)).toEqual([
    { says: 'Beat in 1 mashed banana and ⅓ cup sour cream or yogurt.', uses: ['1 banana, mashed', '⅓ cup sour cream or yogurt'] },
    { says: 'Bake until a skewer comes out clean.', uses: [] },
  ]);
});

test('an ingredient put right on the review screen cooks with the measure it was left with', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const [, sugar] = SAMPLE_RECIPE.ingredients.split('\n');
  const box = label => browser.locator(`fieldset[aria-label="${sugar}"] label:has-text("${label}") input`);
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await box('Amount').fill('3/4');
  await box('Name').fill('caster sugar');
  await keepAndCook(browser, screen);
  const [first] = await cookedSteps(browser, screen, 1);
  expect(first).toEqual({ says: 'Beat 1 cup butter with half the sugar (¼ cup + 2 tablespoons) until pale.', uses: ['1 cup butter, unsalted, softened', '¼ cup + 2 tablespoons caster sugar'] });
});

// With no reading the older matcher writes the amounts into the words.
const MATCHED = [
  { says: 'Knead 3 cups flour and 1 teaspoon salt.', uses: [] },
  { says: 'Rest the dough until doubled.', uses: [] },
];

test('a recipe whose automatic reading failed cooks with matched measures', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, PLAIN);
  await readingSettled(browser);
  await expect(screen.getByTestId('reading-problem')).toBeVisible();
  await keepAndCook(browser, screen);
  const [stored] = await storedRecipes();
  expect(stored.fields.reading).toBeUndefined();
  expect(await cookedSteps(browser, screen, 2)).toEqual(MATCHED);
});

test('a recipe kept after stopping a running reading cooks with matched measures', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  let release;
  const held = new Promise<void>(resolve => { release = resolve; });
  await browser.route(/\/api\/recipe-reading$/, async route => {
    await held;
    await route.abort();
  });
  await review(app, screen, PLAIN);
  await screen.getByRole('button', { name: 'Stop' }).click();
  await keepAndCook(browser, screen);
  release();
  const [stored] = await storedRecipes();
  expect(stored.fields.reading).toBeUndefined();
  expect(await cookedSteps(browser, screen, 2)).toEqual(MATCHED);
});
