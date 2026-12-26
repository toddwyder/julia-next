import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BANANA_RECIPE, SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { emptyLibrary, enter, keep, pictures, review } from './library';

test.beforeEach(emptyLibrary);

test('Every ingredient shows its icon; no match shows the basket and goes on the Icons to make list.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await app.open('/icons-todo');
  await expect(browser.locator('main')).toContainText('No icons are missing from the recipes the AI has read.');
  // The stand-in pictures the butter, sugar and flour, and has no icon for the zest and salt.
  const PICTURES = ['unsalted-butter', 'white-sugar', null, 'all-purpose-flour', null]
    .map(id => (id ? `/icons/${id}.webp` : '/apothecary/basket.png'));
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  expect(await pictures(browser, '[data-testid="reading"] > ul')).toEqual(PICTURES);
  await keep(browser, screen);
  await browser.reload();
  await expect(screen.getByTestId('recipe-ingredients')).toContainText('flour');
  expect(await pictures(browser, '[data-testid="recipe-ingredients"]')).toEqual(PICTURES);
  await review(app, screen, BANANA_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keep(browser, screen);

  await app.open('/settings');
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
  await app.screenshot('icons-todo');
});
