import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../lib/recipe-reading/stand-in.js';
import { COPIED_PAGE } from './copied-page';

// Import on the library a preview serves: fourteen samples, plus what this
// browser keeps. The household library is driven in tests/household/import.e2e.ts.
const ENTRIES = 'ul[aria-label="Recipes"] > li';
const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;
const BOX = "Paste a link, or the recipe's text".replace("'", '’');

// The AI reading starts by itself on every review, and Keep waits for it.
const readingSettled = browser => expect(browser.locator('[data-testid="reading"], [data-testid="reading-problem"]')).toBeVisible({ timeout: 60_000 });

async function openReview(app, browser, screen, text) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(text);
  await screen.getByRole('button', 'Read recipe').tap();
  await expect(screen.getByRole('heading', 'Check the recipe')).toBeVisible();
  await readingSettled(browser);
}

test('a page copied from a recipe site is reviewed, corrected, kept, found again, and still there after a reload', async ({ app, browser, screen }) => {
  const calls = [];
  await browser.route(/.*/, async route => {
    const { url } = route.request;
    if (url.includes('.googleapis.com') || /:(8080|9099)\//.test(url) || url.includes('/api/recipe-events')) calls.push(url);
    await route.fallback();
  });

  await app.open('/recipes');
  await screen.getByRole('link', 'Import').first().tap();
  await expect(browser).toHaveURL(/\/recipes\/import$/);
  await screen.getByLabel(BOX).fill(COPIED_PAGE);
  await screen.getByRole('button', 'Read recipe').tap();
  await expect(screen.getByRole('heading', 'Check the recipe')).toBeFocused();
  await readingSettled(browser);
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue('2 cups moonbeans, soaked\n1 small onion, chopped\n1 teaspoon salt');
  await expect(screen.getByLabel('Preparation, one step on each line')).toHaveValue('Soften the onion in a wide pan.\nAdd the moonbeans and salt, and simmer until tender.');
  await expect(screen.getByLabel('Total time in minutes')).toHaveValue('25');
  await expect(screen.getByText(/^Left out \(\d+ lines\)$/)).toBeVisible();
  await app.screenshot('import-review');

  await screen.getByLabel('Title').fill('Moonbean Stew, Corrected');
  await screen.getByRole('button', 'Keep').tap();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Moonbean Stew, Corrected');
  await expect(browser.locator('article')).toContainText('Serves 4');
  await expect(browser.locator('article')).toContainText('25 min');
  await app.screenshot('import-kept-recipe');

  await browser.back();
  await expect(browser.locator(ENTRIES)).toHaveCount(15);
  await expect(screen.getByRole('button', 'Keep')).toBeHidden();
  await screen.getByLabel('Search your collection').fill('moonbean');
  await screen.getByRole('switch', 'Under 30 minutes').check();
  await expect(browser.locator(ENTRIES)).toHaveCount(1);
  await browser.reload();
  await expect(browser.locator(ENTRIES)).toHaveCount(15);

  // Importing again starts from an empty box, not from the recipe just kept.
  await screen.getByRole('link', 'Import').first().tap();
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  expect(calls).toEqual([]);
});

test('Discard saves nothing and returns to the box', async ({ app, browser, screen }) => {
  await openReview(app, browser, screen, COPIED_PAGE);
  await screen.getByRole('button', 'Discard').tap();
  await expect(screen.getByLabel(BOX)).toBeFocused();
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  expect(await browser.evaluate(() => localStorage.getItem('julia.practice-library.v1'))).toBe(null);
});

test('a reload brings back the review with its corrections, Enter does not keep it, and an empty half is asked about once', async ({ app, browser, screen }) => {
  await openReview(app, browser, screen, COPIED_PAGE);
  await screen.getByLabel('Title').fill('Harbour Stew');
  await browser.reload();
  await expect(screen.getByRole('heading', 'Check the recipe')).toBeVisible();
  await expect(screen.getByLabel('Title')).toHaveValue('Harbour Stew');
  await readingSettled(browser);
  await screen.getByLabel('Title').press('Enter');
  await expect(browser).toHaveURL(/\/recipes\/import$/);
  await screen.getByLabel('Ingredients, one on each line').fill('');
  await screen.getByRole('button', 'Keep').tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'This recipe has no ingredients.' })).toBeVisible();
  await screen.getByRole('button', 'Keep').tap();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Harbour Stew');

  await openReview(app, browser, screen, COPIED_PAGE);
  await screen.getByLabel('Title').fill('harbour stew');
  await screen.getByRole('button', 'Keep').tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'You already have a recipe with this name: Harbour Stew' })).toBeVisible();
  await screen.getByRole('button', 'Keep this one too').tap();
  await browser.waitForURL(KEPT);

  await openReview(app, browser, screen, COPIED_PAGE);
  await screen.getByLabel('Title').fill('Another Name');
  await screen.getByRole('button', 'Keep').tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'You already have this: harbour stew' })).toBeVisible();
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(16);
});

test('text with no recipe in it opens the review with every line under Left out, and Keep says what is missing', async ({ app, browser, screen }) => {
  await openReview(app, browser, screen, 'A quiet evening by the harbour\nNothing was cooked that day');
  await expect(screen.getByText(/Everything you pasted is under Left out/)).toBeVisible();
  await expect(screen.getByTestId('left-out')).toContainText('Nothing was cooked that day');
  await screen.getByLabel('Title').fill('Harbour Supper');
  await screen.getByRole('button', 'Keep').tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'Add the ingredients or the preparation' })).toBeVisible();
  await expect(screen.getByLabel('Ingredients, one on each line')).toBeFocused();
  await expect(browser).toHaveURL(/\/recipes\/import$/);
  await app.screenshot('import-nothing-found');
});

test('a link Julia cannot open, an empty box and a lost connection each say what to do and keep what was typed', async ({ app, browser, screen }) => {
  await app.open('/recipes/import');
  const read = screen.getByRole('button', 'Read recipe');
  await read.tap();
  await expect(screen.getByRole('alert').filter({ hasText: "Paste a link or a recipe's text first." })).toBeVisible();
  await screen.getByLabel(BOX).fill('http://192.168.1.1/recipe');
  await read.tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'Julia cannot open that link.' })).toBeVisible();
  await expect(screen.getByLabel(BOX)).toHaveValue('http://192.168.1.1/recipe');
  await expect(screen.getByLabel(BOX)).toBeFocused();
  await browser.setNetwork('offline');
  await read.tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'Reading a link needs a connection.' })).toBeVisible();
  await expect(screen.getByLabel(BOX)).toHaveValue('http://192.168.1.1/recipe');
});

test('a full browser store fails the Keep, keeps the page as it was, and Keep works once there is room', async ({ app, browser, screen }) => {
  await openReview(app, browser, screen, COPIED_PAGE);
  await screen.getByLabel('Title').fill('Second Try Stew');
  await browser.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(...args) {
      if (args[0] !== 'julia.practice-library.v1') return real.apply(this, args);
      Storage.prototype.setItem = real;
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await screen.getByRole('button', 'Keep').tap();
  await expect(screen.getByRole('alert').filter({ hasText: 'Julia could not keep this recipe.' })).toBeVisible();
  await expect(screen.getByLabel('Title')).toHaveValue('Second Try Stew');
  await screen.getByRole('button', 'Keep').tap();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Second Try Stew');
});

for (const width of [390, 1440]) {
  test(`the import and review screens fit at ${width}px`, async ({ app, browser, screen }) => {
    await browser.setViewport({ width, height: 900 });
    await app.open('/recipes/import');
    await expect(screen.getByLabel(BOX)).toBeVisible();
    const overflow = [await browser.evaluate(() => document.documentElement.scrollWidth - innerWidth)];
    await app.screenshot(`import-${width}`);
    await screen.getByLabel(BOX).fill(COPIED_PAGE);
    await screen.getByRole('button', 'Read recipe').tap();
    await expect(screen.getByRole('heading', 'Check the recipe')).toBeVisible();
    const review = await browser.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      scrollsInside: [...document.querySelectorAll('form textarea')].some(box => box.scrollHeight > box.clientHeight + 1),
    }));
    await app.screenshot(`import-review-${width}`);
    overflow.push(review.overflow);
    expect(Math.max(...overflow)).toBeLessThanOrEqual(0);
    expect(review.scrollsInside).toBe(false);
  });
}

test('a preview cooks an imported recipe with each measure beside its ingredient, also after a reload', async ({ app, browser, screen }) => {
  const { title, ingredients, steps } = SAMPLE_RECIPE;
  await openReview(app, browser, screen, `${title}\nIngredients\n${ingredients}\nMethod\n${steps}`);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await screen.getByRole('button', 'Keep').tap();
  await browser.waitForURL(KEPT);
  await browser.reload();
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(browser.locator('section[aria-current="step"] > p')).toHaveText('Beat the butter (1 cup) with half the sugar (¼ cup) until pale.');
  await expect(browser.locator('[data-testid="step-ingredients"] li').first()).toHaveText('1 cup butter, unsalted, softened');
});
