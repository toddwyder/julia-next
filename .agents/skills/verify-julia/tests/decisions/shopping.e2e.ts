import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { emptyLibrary, enter } from './library';

test.beforeEach(emptyLibrary);

const add = async (screen, name: string) => {
  await screen.getByLabel('Add an item').fill(name);
  await screen.getByLabel('Add an item').press('Enter');
};
const headings = browser => browser.evaluate(() => [...document.querySelectorAll('main section h2')].map(heading => heading.textContent));
const box = (screen, name: string) => screen.getByRole('checkbox', { name });

test('I tick items off with a short Undo for a mistake, and one button clears everything I have ticked, after a confirmation.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport({ width: 390, height: 844 });
  await enter(browser);
  await app.open('/shopping');
  for (const name of ['Milk', 'Bananas', 'Bread']) await add(screen, name);

  await box(screen, 'Milk').click();
  await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
  await expect(box(screen, 'Milk')).not.toBeChecked();

  await box(screen, 'Milk').click();
  await box(screen, 'Bananas').click();
  // Both settle once their moment to undo is past.
  await expect(screen.getByRole('button', { name: /^Undo ticking/ })).toHaveCount(0);
  await expect(browser.locator('main details summary')).toHaveText('Done (2)');

  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect(browser.locator('main details summary')).toHaveText('Done (2)');
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await screen.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(browser.locator('main details')).toHaveCount(0);
  await expect(box(screen, 'Bread')).toBeVisible();
  await expect(browser.locator('main input[type="checkbox"]')).toHaveCount(1);
});

test('Items are grouped by store aisle in a standard order.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport({ width: 390, height: 844 });
  await enter(browser);
  await app.open('/shopping');
  for (const name of ['Toilet paper', 'Gizmo', 'Ice cream', 'Flour', 'Milk', 'Chicken thighs', 'Bananas']) await add(screen, name);
  await expect(browser.locator('main input[type="checkbox"]')).toHaveCount(7);
  expect(await headings(browser)).toEqual(['Produce', 'Meat & Seafood', 'Dairy & Eggs', 'Baking & Spices', 'Frozen Foods', 'Household & Personal Care', 'Miscellaneous']);
});
