import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BANANA_RECIPE, SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { TODD, resetHousehold, signIn, storedRecipeCount, storedRecipes } from './household';

// The AI reading, signed in. The dev server has no AI key, so the hand-written
// stand-in answers: it reads its two sample recipes and refuses every other one.
const BOX = 'Paste a link, or the recipe’s text';
const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;
const pasted = ({ title, ingredients, steps }) => `${title}\nIngredients\n${ingredients}\nMethod\n${steps}`;
const OTHER = { title: 'Lantern Loaf', ingredients: '3 cups flour\n1 teaspoon salt', steps: 'Knead the flour and salt.\nDust with flour.' };

test.beforeEach(resetHousehold);

/** The bodies the page sends to be read, letting each one through. */
async function readingRequests(browser) {
  const asked = [];
  await browser.route(/\/api\/recipe-reading$/, async route => {
    asked.push(route.request.postData);
    await route.fallback();
  });
  return asked;
}

async function review(app, screen, recipe) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(pasted(recipe));
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue(recipe.ingredients);
  await expect(screen.getByLabel('Preparation, one step on each line')).toHaveValue(recipe.steps);
}

async function shoot(app, browser, name, selector) {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await browser.setViewport({ width, height });
    await browser.evaluate(query => { document.querySelector(query).scrollIntoView({ block: 'start' }); return 'shown'; }, selector);
    expect(await browser.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await app.screenshot(`${name}-${width}`);
  }
}

// Each picture's address, once it has loaded: a missing file would read as ''.
const pictures = (browser, within) => browser.evaluate(async query => Promise.all(
  [...document.querySelectorAll(`${query} img`)].map(async image => {
    await image.decode().catch(() => {});
    return image.naturalWidth ? image.getAttribute('src') : '';
  }),
), within);

// One box, or the icon button, under the ingredient line written like this.
const under = (line, name) => `fieldset[aria-label="${line}"] label:has-text("${name}") input`;
const iconButton = line => `fieldset[aria-label="${line}"] button[aria-label^="Icon:"]`;

async function pickIcon(browser, screen, line, search, name) {
  await browser.locator(iconButton(line)).click();
  await screen.getByLabel('Search the icons').fill(search);
  await browser.locator(`dialog[open] li button:text-is("${name}")`).click();
  await expect(browser.locator('dialog[open]')).toHaveCount(0);
}

const next = screen => screen.getByRole('button', { name: 'Next' }).click();
// The step's sentence exactly as the page holds it, with no whitespace tidied.
const sentence = browser => browser.evaluate(() => document.querySelector('section[aria-current="step"] > p').textContent);

test('the AI reading is checked, kept, and cooked with no amount on the dusting step', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const asked = await readingRequests(browser);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByRole('heading', { name: 'How Julia read it' })).toBeFocused();
  expect(asked.length).toBe(1);
  const panel = screen.getByTestId('reading');
  await expect(panel).toContainText('made up by a stand-in');
  await expect(panel).toContainText('flour: no amount given');
  await expect(panel).toContainText('flour: uses all (2 cups)');
  await expect(panel).toContainText('sugar: uses half (¼ cup)');
  await expect(screen.getByTestId('keep-note')).toHaveText('Keep saves your words and this reading.');
  // The stand-in pictures the butter, sugar and flour, and has no icon for the zest and salt.
  const PICTURES = ['unsalted-butter', 'white-sugar', null, 'all-purpose-flour', null]
    .map(id => (id ? `/icons/${id}.webp` : '/apothecary/basket.png'));
  expect(await pictures(browser, '[data-testid="reading"] > ul')).toEqual(PICTURES);
  await shoot(app, browser, 'reading-panel', '[data-testid="reading"]');
  expect(await storedRecipeCount()).toBe(0);

  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await browser.reload();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('flour');
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('2 cups');
  expect(await pictures(browser, '[data-testid="recipe-ingredients"]')).toEqual(PICTURES);
  await shoot(app, browser, 'reading-icons', '#ingredients-heading');
  await screen.getByText('Ingredients as written').click();
  expect(await browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients-written"] > span')]
    .map(line => new URL(getComputedStyle(line, '::before').backgroundImage.slice(5, -2)).pathname))).toEqual(PICTURES);
  await shoot(app, browser, 'reading-icons-written', '[data-testid="recipe-ingredients-written"]');
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const used = screen.getByTestId('step-ingredients');
  const lines = SAMPLE_RECIPE.steps.split('\n');
  expect(await sentence(browser)).toBe('Beat 1 cup butter with half the sugar (¼ cup) until pale.');
  await next(screen);
  expect(await sentence(browser)).toBe('Mix in 2 teaspoons lemon zest, then stir in 2 cups flour and ¼ teaspoon salt to make a soft dough.');
  await expect(used).toContainText('2 cups flour');
  await next(screen);
  expect(await sentence(browser)).toBe(lines[2]);
  await expect(used).toHaveText('flour');
  await shoot(app, browser, 'reading-dusting-step', 'section[aria-current="step"]');
  await next(screen);
  expect(await sentence(browser)).toBe(lines[3]);
  await expect(used).toHaveText('flour');
  await next(screen);
  expect(await sentence(browser)).toBe('Cut into fingers, scatter the rest of the sugar (¼ cup) over the top and bake until pale gold.');
});

test('an either/or ingredient is listed under the step, with its amount in the sentence', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, BANANA_RECIPE);
  await expect(browser.locator('[data-testid="reading"] > ul > li:first-child')).toHaveText('For the batter:');
  await expect(browser.locator('[data-testid="reading"] > ul > li:first-child input')).toHaveCount(0);
  await shoot(app, browser, 'reading-heading-panel', '[data-testid="reading"]');
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(browser.locator('[data-testid="recipe-ingredients"] h3')).toHaveText('For the batter');
  await expect(browser.locator('[data-testid="recipe-ingredients"] li[data-ingredient-id]')).toHaveCount(2);
  await shoot(app, browser, 'reading-heading-list', '#ingredients-heading');
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const [, second] = BANANA_RECIPE.steps.split('\n');
  expect(await sentence(browser)).toBe('Beat in 1 mashed banana and ⅓ cup sour cream or yogurt.');
  expect(await browser.evaluate(() => [...document.querySelectorAll('[data-testid="step-ingredients"] li')].map(row => row.textContent)))
    .toEqual(['1 banana, mashed', '⅓ cup sour cream or yogurt']);
  await shoot(app, browser, 'reading-either-or-step', 'section[aria-current="step"]');
  await next(screen);
  expect(await sentence(browser)).toBe(second);
});

test('when the AI fails, the reason is shown and the recipe is kept as written', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await browser.setViewport({ width: 390, height: 844 });
  await review(app, screen, OTHER);
  const problem = screen.getByTestId('reading-problem');
  await expect(problem).toBeVisible();
  // On a phone the failure must be seen without scrolling to it.
  const edges = await browser.evaluate(() => {
    const box = document.querySelector('[data-testid="reading-problem"]').getBoundingClientRect();
    return { above: box.top, below: innerHeight - box.bottom };
  });
  expect(edges.above).toBeGreaterThan(0);
  expect(edges.below).toBeGreaterThan(0);
  await expect(problem).toContainText('Google does not let its AI be used from where the server is.');
  await expect(problem).toContainText('(HTTP 502)');
  await expect(problem).toContainText('Keep saves it as written.');
  await shoot(app, browser, 'reading-failed', '[data-testid="reading-problem"]');

  // A server that answers with no JSON, and one that cannot be reached, are said too.
  await browser.route(/\/api\/recipe-reading$/, route => route.fulfill({ status: 504, contentType: 'text/html', body: '<h1>Gateway Timeout</h1>' }));
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toContainText('The AI reading did not work. (HTTP 504)');
  await browser.unroute(/\/api\/recipe-reading$/);
  await browser.route(/\/api\/recipe-reading$/, route => route.abort());
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toContainText('Julia could not reach its server');

  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('3 cups flour');
  const [stored] = await storedRecipes();
  expect(stored.fields.reading).toBeUndefined();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  // With no reading, cook mode is what it was: the amount is matched into the words.
  await expect(browser.locator('section[aria-current="step"] strong').first()).toHaveText('3 cups');
});

test('a reading that was stopped is not restarted, and Try again reads it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  let asked = 0;
  // Never answered, so the reading is still on its way when Stop is pressed.
  let release;
  const held = new Promise<void>(resolve => { release = resolve; });
  await browser.route(/\/api\/recipe-reading$/, async route => {
    asked += 1;
    await held;
    await route.abort();
  });
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByText('Julia is reading it…', { exact: false })).toBeVisible();
  await screen.getByRole('button', { name: 'Keep' }).click();
  await expect(screen.getByRole('alert').filter({ hasText: 'Julia is still reading.' })).toBeVisible();
  expect(await storedRecipeCount()).toBe(0);
  await screen.getByRole('button', { name: 'Stop' }).click();
  await expect(screen.getByTestId('reading-problem')).toContainText('You stopped the reading.');
  expect(asked).toBe(1);
  release();
  await browser.unroute(/\/api\/recipe-reading$/);
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect(screen.getByTestId('reading')).toBeVisible();
});

test('words changed after a reading are kept without it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await screen.getByLabel('Preparation, one step on each line').fill(`${SAMPLE_RECIPE.steps}\nCool on a rack.`);
  await expect(screen.getByTestId('reading')).toContainText('It is out of date and will not be saved');
  await expect(screen.getByTestId('keep-note')).toContainText('Keep saves your words only.');
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  const [stored] = await storedRecipes();
  expect(stored.fields.reading).toBeUndefined();
});

test('what Julia read is put right under each line, and kept as it was left', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const [butter, sugar, zest] = SAMPLE_RECIPE.ingredients.split('\n');
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(browser.locator(under(sugar, 'Amount'))).toHaveValue('½');

  // Words that are not an amount are pointed at, and nothing is saved.
  await browser.locator(under(sugar, 'Amount')).fill('some');
  await screen.getByRole('button', { name: 'Keep' }).click();
  await expect(screen.getByRole('alert').filter({ hasText: 'One amount is not a number.' })).toBeVisible();
  expect(await storedRecipeCount()).toBe(0);

  // The red flag follows what is in the box.
  await browser.locator(under(sugar, 'Amount')).fill('3/4');
  await expect(screen.getByTestId('reading')).toContainText('The amount 0.75 is not written in this line.');
  await browser.locator(under(sugar, 'Unit')).fill('cups');
  await browser.locator(under(sugar, 'Name')).fill('caster sugar');
  await expect(screen.getByTestId('reading')).toContainText('caster sugar: uses half (⅜ cup)');
  await pickIcon(browser, screen, zest, 'lemon', 'Lemons');
  await pickIcon(browser, screen, butter, 'butter', 'Basket (no icon)');
  await expect(screen.getByTestId('keep-note')).toContainText('There is 1 red flag above');
  await shoot(app, browser, 'reading-edited', '[data-testid="reading"]');
  await browser.locator(iconButton(butter)).click();
  await screen.getByLabel('Search the icons').fill('sugar');
  await app.screenshot('reading-icon-picker-390');
  await screen.getByRole('button', { name: 'Cancel' }).click();

  // Reading again would undo all this, so it is said first.
  await screen.getByRole('button', { name: 'Have the AI read it again' }).click();
  await expect(screen.getByRole('alert').filter({ hasText: 'replaces your changes' })).toBeVisible();
  await expect(browser.locator(under(sugar, 'Name'))).toHaveValue('caster sugar');
  // A second reading that fails takes nothing with it.
  await browser.route(/\/api\/recipe-reading$/, route => route.abort());
  await screen.getByRole('button', { name: 'Have the AI read it again' }).click();
  await expect(screen.getByTestId('reading-problem')).toContainText('Your changes to the reading below are still there.');
  await expect(browser.locator(under(sugar, 'Name'))).toHaveValue('caster sugar');
  await browser.unroute(/\/api\/recipe-reading$/);

  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await browser.reload();
  const list = screen.getByTestId('recipe-ingredients');
  await expect(list).toContainText('¾ cup');
  await expect(list).toContainText('caster sugar');
  expect((await pictures(browser, '[data-testid="recipe-ingredients"]')).slice(0, 3))
    .toEqual(['/apothecary/basket.png', '/icons/white-sugar.webp', '/icons/lemons.webp']);
  const [stored] = await storedRecipes();
  const [first, second, third] = stored.fields.reading.mapValue.fields.ingredients.arrayValue.values.map(value => value.mapValue.fields);
  expect(first.icon).toEqual({ nullValue: null });
  expect(second.quantity).toEqual({ doubleValue: 0.75 });
  expect(third.icon).toEqual({ stringValue: 'lemons' });

  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect(screen.getByTestId('step-ingredients')).toContainText('⅜ cup caster sugar');
});

test('ingredients with no icon are listed to be made, counted over the kept recipes, and copied', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/icons-todo');
  await expect(browser.locator('main')).toContainText('No icons are missing from the recipes the AI has read.');
  for (const recipe of [SAMPLE_RECIPE, BANANA_RECIPE]) {
    await review(app, screen, recipe);
    await expect(screen.getByTestId('reading')).toBeVisible();
    await screen.getByRole('button', { name: 'Keep' }).click();
    await browser.waitForURL(KEPT);
  }
  await app.open('/recipes');
  await screen.getByRole('link', { name: 'Icons to make' }).click();
  const rows = browser.locator('ul[aria-label="Icons to make"] li');
  await expect(rows).toHaveCount(3);
  expect(await browser.evaluate(() => [...document.querySelectorAll('ul[aria-label="Icons to make"] li')].map(row => [...row.children].map(part => part.textContent))))
    .toEqual([['lemon zest', '1'], ['salt', '1'], ['sour cream', '1']]);
  await browser.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { (window as any).copied = text; } } });
    return 'clipboard replaced';
  });
  await screen.getByRole('button', { name: 'Copy list' }).click();
  await expect(screen.getByText('Copied.')).toBeVisible();
  expect(await browser.evaluate(() => (window as any).copied)).toBe('lemon zest — 1\nsalt — 1\nsour cream — 1');
  await shoot(app, browser, 'icons-todo', 'main');
});
