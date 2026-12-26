import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { emptyLibrary, enter, keep, pictures, review } from './library';

test.beforeEach(emptyLibrary);

test('On the review screen I can fix an ingredient\'s amount, unit, name and icon, and Keep saves what I left.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const [butter, sugar, zest] = SAMPLE_RECIPE.ingredients.split('\n');
  // One box, or the icon button, under the ingredient line written like this.
  const under = (line, name) => browser.locator(`fieldset[aria-label="${line}"] label:has-text("${name}") input`);
  const pickIcon = async (line, search, name) => {
    await browser.locator(`fieldset[aria-label="${line}"] button[aria-label^="Icon:"]`).click();
    await screen.getByLabel('Search the icons').fill(search);
    await browser.locator(`dialog[open] li button:text-is("${name}")`).click();
    await expect(browser.locator('dialog[open]')).toHaveCount(0);
  };
  await enter(browser);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await expect(under(sugar, 'Amount')).toHaveValue('½');
  await under(sugar, 'Amount').fill('3/4');
  await under(sugar, 'Unit').fill('tablespoon');
  await under(sugar, 'Name').fill('caster sugar');
  await pickIcon(zest, 'lemon', 'Lemons');
  await pickIcon(butter, 'butter', 'Basket (no icon)');
  await keep(browser, screen);
  await browser.reload();

  const list = screen.getByTestId('recipe-ingredients');
  await expect(list).toContainText('¾ tablespoon');
  await expect(list).toContainText('caster sugar');
  expect((await pictures(browser, '[data-testid="recipe-ingredients"]')).slice(0, 3))
    .toEqual(['/apothecary/basket.png', '/icons/white-sugar.webp', '/icons/lemons.webp']);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect(screen.getByTestId('step-ingredients')).toContainText('⅜ tablespoon caster sugar');
});
