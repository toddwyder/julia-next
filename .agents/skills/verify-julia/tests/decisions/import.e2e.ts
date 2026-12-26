import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { readingSettled } from '../household/household';
import { BOX, emptyLibrary, enter, keptCount, pasted, review } from './library';

const TEXT = { title: 'Lantern Loaf', ingredients: '3 cups flour\n1 teaspoon salt', steps: 'Knead the dough.\nBake until golden.' };

test.beforeEach(emptyLibrary);

test('Opening Import gives an empty box; only a reload brings back an unfinished import.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await review(app, screen, TEXT);
  await screen.getByLabel('Title').fill('Lantern Loaf, Half Done');
  await browser.reload();
  await expect(screen.getByLabel('Title')).toHaveValue('Lantern Loaf, Half Done');

  await readingSettled(browser);
  await screen.getByRole('link', { name: 'Library' }).click();
  await expect(browser).toHaveURL(/\/recipes$/);
  await screen.getByRole('link', { name: 'Import' }).first().click();
  // Next keeps the Import page in the document, hidden, while the Library is on
  // screen, so its box can be read before the tap has arrived. A reload then
  // would reload the Library.
  await expect(browser).toHaveURL(/\/recipes\/import$/);
  await expect(screen.getByLabel(BOX)).toBeVisible();
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeHidden();
  await browser.reload();
  await expect(screen.getByLabel(BOX)).toHaveValue('');

  // Leaving by a full page load runs no cleanup, so arriving has to forget it.
  await screen.getByLabel(BOX).fill(pasted(TEXT));
  await app.open('/recipes');
  await app.open('/recipes/import');
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  expect(await keptCount(browser)).toBe(0);
});

test('Nothing is saved until I press Keep.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await review(app, screen, TEXT);
  await readingSettled(browser);
  expect(await keptCount(browser)).toBe(0);
  await screen.getByRole('link', { name: 'Library' }).click();
  await expect(browser).toHaveURL(/\/recipes$/);
  expect(await keptCount(browser)).toBe(0);

  await review(app, screen, TEXT);
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Discard' }).click();
  await expect(screen.getByLabel(BOX)).toBeFocused();
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  expect(await keptCount(browser)).toBe(0);
});

test('Julia reads the recipe by herself when the review screen opens; there is no button to press.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  let asked = 0;
  // Held unanswered, so the screen can be looked at while Julia is still reading.
  let release;
  const held = new Promise<void>(resolve => { release = resolve; });
  await browser.route(/\/api\/recipe-reading$/, async route => {
    asked += 1;
    await held;
    await route.fallback();
  });
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByText('Julia is reading it…', { exact: false })).toBeVisible();
  expect(asked).toBe(1);
  expect(await browser.evaluate(() => [...document.querySelectorAll('form button')].map(button => button.textContent)))
    .toEqual(['Stop', 'Keep', 'Discard']);
  release();
  await expect(screen.getByTestId('reading')).toBeVisible();
  expect(asked).toBe(1);
});
