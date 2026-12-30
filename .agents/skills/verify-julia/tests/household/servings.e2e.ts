import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';

import { keep, review } from '../decisions/library';
import { TODD, resetHousehold, signIn, storedRecipes } from './household';

// What scaling says beside the amounts, on a recipe that gives no yield and no
// reading: the stand-in does not know it, so only its ingredient lines scale.
const PIE = {
  title: 'Lantern Pie',
  ingredients: '2 eggs\n1 teaspoon ground cinnamon\n1 cup milk\na pinch of salt',
  steps: 'Heat the oven to 350°F and grease a 9-inch dish.\nWhisk the eggs, milk and cinnamon, then bake for 40 minutes.',
};

test.beforeEach(resetHousehold);

test('a recipe with no yield offers half, double and triple, and says what was not scaled', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, PIE);
  await keep(browser, screen);
  await browser.reload();
  const servings = screen.getByRole('group', { name: 'Servings' });
  const list = screen.getByTestId('recipe-ingredients');
  await expect(servings).toContainText('Original amounts');
  await expect(servings.getByRole('button', { name: 'More servings' })).toHaveCount(0);
  await servings.getByRole('button', { name: 'Double' }).click();
  await expect(list).toContainText('4 eggs');
  await expect(list).toContainText('a pinch of salt');
  await expect(list).not.toContainText('season to taste');
  await servings.getByRole('button', { name: 'Triple' }).click();
  await expect(list).toContainText('6 eggs');
  await expect(list).toContainText('1 tablespoon ground cinnamon season to taste');
  await expect(browser.locator('p:has-text("Pan size, oven temperature and cooking time were not changed.")')).toBeVisible();
  await expect(browser.locator('p:has-text("Amounts written inside the steps are not changed.")')).toBeVisible();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await screen.getByRole('button', { name: 'Next' }).click();
  const step = browser.locator('section[aria-label="Step 2"]');
  await expect(step).toContainText('Whisk the eggs, milk and cinnamon, then bake for 40 minutes.');
  await expect(step).toContainText('cinnamon: season to taste');
  await expect(browser.locator('p:has-text("Amounts written inside the steps are not changed. Cooking time was not changed.")')).toBeVisible();
});

test('at 320 px the servings control is reached and pressed with the keyboard alone', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, PIE);
  await keep(browser, screen);
  await browser.setViewport({ width: 320, height: 640 });
  await browser.reload();
  await expect(screen.getByRole('group', { name: 'Servings' })).toBeVisible();
  const focused = () => browser.evaluate(() => document.activeElement?.textContent);
  for (let presses = 0; presses < 40 && await focused() !== 'Double'; presses++) await browser.keyboard.press('Tab');
  expect(await focused()).toBe('Double');
  await browser.keyboard.press('Enter');
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('4 eggs');
  // In view where the keyboard left it, clear of the toolbar, and nothing runs off the side.
  expect(await browser.evaluate(() => {
    const box = document.activeElement!.getBoundingClientRect();
    const shown = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return shown === document.activeElement && document.documentElement.scrollWidth <= window.innerWidth;
  })).toBe(true);
});

const HARD = {
  title: 'Lantern Cake',
  ingredients: '1 lb 4 oz flour\n1 teaspoon salt\n1 (14 oz) can tomatoes\n1\u20442 cup milk\n7\u20138 Tbsp oil',
  steps: 'Grease a 6 cup Bundt pan.\nAdd 1 teaspoon salt.\nAdd the flour, milk and oil.\nBake at 30 c. for 2 h.',
};

test('tripled, the list is scaled and every step keeps its own words', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, HARD);
  await keep(browser, screen);
  await browser.reload();
  await screen.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Triple' }).click();
  const list = screen.getByTestId('recipe-ingredients');
  for (const shown of ['3 lb 12 oz flour', '1 tablespoon salt', '3 (14 oz) cans tomatoes', '1½ cups milk', '1¼ cups + 1 Tbsp–1½ cups oil'])
    await expect(list).toContainText(shown);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const says = [
    'Grease a 6 cup Bundt pan.',
    'Add 1 teaspoon salt.',
    'Add the flour, milk and oil.',
    'Bake at 30 c. for 2 h.',
  ];
  for (const [index, said] of says.entries()) {
    if (index) await screen.getByRole('button', { name: 'Next' }).click();
    const step = browser.locator(`section[aria-label="Step ${index + 1}"]`);
    await expect(browser.locator(`section[aria-label="Step ${index + 1}"] > p`).first()).toHaveText(said);
    if (index === 0) await expect(browser.locator('p:has-text("Pan size was not changed.")')).toBeVisible();
    if (index === 1) await expect(step).toContainText('salt: season to taste');
    if (index === 3) await expect(browser.locator('p:has-text("Oven temperature and cooking time were not changed.")')).toBeVisible();
  }
});

test('a yield in dozens counts the cookies', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, PIE);
  await screen.getByLabel('Serves or makes').fill('2 dozen cookies');
  await keep(browser, screen);
  await browser.reload();
  const servings = screen.getByRole('group', { name: 'Servings' });
  await expect(servings).toContainText('Servings: 24');
  await servings.getByRole('button', { name: 'More servings' }).click();
  await expect(servings).toContainText('Servings: 25');
  await servings.getByRole('button', { name: 'Double' }).click();
  await expect(servings).toContainText('Servings: 48');
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('4 eggs');
});

test('cook mode lists a read recipe\'s scaled ingredients with the same amounts, names and notes as the recipe screen', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keep(browser, screen);
  await browser.reload();
  await screen.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
  // The recipe screen says the amount first and cook mode's list says it last, so the two are compared apart.
  const rows = () => browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients"] li')].map(row => {
    const amount = row.querySelector('strong')?.textContent ?? '';
    return { amount, rest: row.textContent.replace(amount, '').trim() };
  }));
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('4 cups');
  const listed = await rows();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await screen.getByText('Ingredients, scaled').click();
  expect(await rows()).toEqual(listed);
  // Cook mode's own list still says each amount last.
  expect(await browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients"] li')].map(row => row.textContent)))
    .toEqual(listed.map(({ amount, rest }) => rest + amount));
});

test('a recipe kept as written reads amount first on the recipe screen, doubled too, and keeps its words', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await screen.getByLabel('Recipe Title').fill('Kept As Written');
  await screen.getByLabel('Ingredients').fill('flour 1/2 cup\n2 cups milk');
  await screen.getByLabel('Instructions').fill('Stir together.');
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  const list = () => browser.evaluate(() => document.querySelector('[data-testid="recipe-ingredients"]').textContent);
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('1/2 cup flour');
  expect(await list()).toBe('1/2 cup flour\n2 cups milk');
  await screen.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('4 cups');
  expect(await list()).toBe('1 cup flour\n4 cups milk');
  expect((await storedRecipes())[0].fields.ingredients.stringValue).toBe('flour 1/2 cup\n2 cups milk');
  // Cook mode's list reads as before.
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await screen.getByText('Ingredients, scaled').click();
  expect(await list()).toBe('flour 1/2 cup\n4 cups milk');
});
