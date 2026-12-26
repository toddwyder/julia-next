import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BANANA_RECIPE, SAMPLE_RECIPE, TOFFEE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { TODD, readingSettled, resetHousehold, signIn, storedRecipes } from './household';

// The measures a cook sees on each step, followed the whole way: paste, review,
// Keep, a full reload of the kept recipe, Start cooking. Every step is read in
// full, so a measure that goes missing or is made up fails here.
const BOX = 'Paste a link, or the recipe’s text';
const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;
const PLAIN = { title: 'Lantern Loaf', ingredients: '3 cups flour\n1 teaspoon salt', steps: 'Knead the flour and salt.\nRest the dough until doubled.' };

test.beforeEach(resetHousehold);

async function review(app, browser, screen, { title, ingredients, steps }) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(`${title}\nIngredients\n${ingredients}\nMethod\n${steps}`);
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue(ingredients);
}

async function keepAndCook(browser, screen) {
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await browser.reload();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
}

/** Each step as the cook sees it: its sentence, then what is listed under it. */
async function cookedSteps(browser, screen, count) {
  const seen = [];
  for (let step = 1; step <= count; step++) {
    if (step > 1) await screen.getByRole('button', { name: 'Next' }).click();
    await expect(browser.locator(`section[aria-label="Step ${step}"]`)).toBeVisible();
    seen.push(await browser.evaluate(() => ({
      says: document.querySelector('section[aria-current="step"] > p').textContent,
      uses: [...document.querySelectorAll('[data-testid="step-ingredients"] li')].map(row => row.textContent),
    })));
  }
  return seen;
}

test('a recipe kept with an AI reading cooks with each measure written as a recipe writes it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, browser, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keepAndCook(browser, screen);
  expect(await cookedSteps(browser, screen, 5)).toEqual([
    { says: 'Beat 1 cup butter with half the sugar (¼ cup) until pale.', uses: ['1 cup butter, unsalted, softened', '¼ cup sugar'] },
    { says: 'Mix in 2 teaspoons lemon zest, then stir in 2 cups flour and ¼ teaspoon salt to make a soft dough.', uses: ['2 teaspoons lemon zest', '2 cups flour', '¼ teaspoon salt'] },
    { says: 'Lightly dust the surface with flour and roll the dough out.', uses: ['flour'] },
    { says: 'Add more flour if the dough is sticky.', uses: ['flour'] },
    { says: 'Cut into fingers, scatter the rest of the sugar (¼ cup) over the top and bake until pale gold.', uses: ['¼ cup sugar'] },
  ]);
  await app.screenshot('cook-measures-reading');
});

test('an either/or and a counted ingredient get their measures in front', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, browser, screen, BANANA_RECIPE);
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
  await review(app, browser, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await box('Amount').fill('3/4');
  await box('Name').fill('caster sugar');
  await keepAndCook(browser, screen);
  const [first] = await cookedSteps(browser, screen, 1);
  expect(first).toEqual({ says: 'Beat 1 cup butter with half the sugar (⅜ cup) until pale.', uses: ['1 cup butter, unsalted, softened', '⅜ cup caster sugar'] });
});

test('the amount goes before the whole of a two-word ingredient as the step names it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, browser, screen, TOFFEE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keepAndCook(browser, screen);
  expect((await cookedSteps(browser, screen, 3)).map(step => step.says)).toEqual([
    'Beat 6 tablespoons butter and ⅓ cup brown sugar on medium-high speed.',
    'Whisk 1 cup all-purpose flour with 1 teaspoon baking soda.',
    'Pour in 2 tablespoons olive oil.',
  ]);
});

// With no reading the older matcher writes the amounts into the words.
const MATCHED = [
  { says: 'Knead 3 cups flour and 1 teaspoon salt.', uses: [] },
  { says: 'Rest the dough until doubled.', uses: [] },
];

test('a recipe whose automatic reading failed cooks with matched measures', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, browser, screen, PLAIN);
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
  await review(app, browser, screen, PLAIN);
  await screen.getByRole('button', { name: 'Stop' }).click();
  await keepAndCook(browser, screen);
  release();
  const [stored] = await storedRecipes();
  expect(stored.fields.reading).toBeUndefined();
  expect(await cookedSteps(browser, screen, 2)).toEqual(MATCHED);
});
