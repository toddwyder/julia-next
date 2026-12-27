import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { keep, review } from '../decisions/library';
import { TODD, resetHousehold, signIn } from './household';

// What scaling says beside the amounts, on a recipe that gives no yield and no
// reading: the stand-in does not know it, so its lines are scaled as written.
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
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await screen.getByRole('button', { name: 'Next' }).click();
  const step = browser.locator('section[aria-label="Step 2"]');
  await expect(step).toContainText('Whisk 6 eggs, 3 cups milk and 1 tablespoon cinnamon, then bake for 40 minutes.');
  await expect(step).toContainText('cinnamon: season to taste');
  await expect(browser.locator('p:has-text("Cooking time was not changed.")')).toBeVisible();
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
