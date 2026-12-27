import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { storedRecipes } from '../household/household';
import { cookedSteps, emptyLibrary, enter, keep, pictures, review } from './library';

test.beforeEach(emptyLibrary);

const [butter, sugar, zest] = SAMPLE_RECIPE.ingredients.split('\n');
const [beat] = SAMPLE_RECIPE.steps.split('\n');

/** The one recipe as the library holds it. */
const stored = browser => process.env.JULIA_VERIFY_DEMO === '1'
  ? browser.evaluate(() => localStorage.getItem('julia.practice-library.v1'))
  : storedRecipes().then(JSON.stringify);

const under = (browser, line, name) => browser.locator(`fieldset[aria-label="${line}"] label:has-text("${name}") input`);

async function keptAndOpen(app, browser, screen) {
  await enter(browser);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keep(browser, screen);
  await browser.reload();
}

async function edit(screen) {
  await screen.getByRole('link', { name: 'Edit' }).click();
  await expect(screen.getByLabel('Title')).toBeVisible();
}

test('From a kept recipe I can press Edit and change its title, ingredients (amount, unit, name, icon) and steps, and what I leave is what\'s saved.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await keptAndOpen(app, browser, screen);
  await edit(screen);
  await screen.getByLabel('Title').fill('Caster Shortbread');
  await under(browser, sugar, 'Amount').fill('3/4');
  await under(browser, sugar, 'Unit').fill('tablespoon');
  await under(browser, sugar, 'Name').fill('caster sugar');
  await browser.locator(`fieldset[aria-label="${zest}"] button[aria-label^="Icon:"]`).click();
  await screen.getByLabel('Search the icons').fill('lemon');
  await browser.locator('dialog[open] li button:text-is("Lemons")').click();
  await screen.getByLabel('Step 1', { exact: true }).fill('Beat the butter with half the caster sugar until very pale.');
  await screen.getByRole('button', { name: 'Save' }).click();
  await expect(screen.getByTestId('recipe-title')).toContainText('Caster Shortbread');
  await browser.reload();

  await expect(screen.getByTestId('recipe-title')).toContainText('Caster Shortbread');
  const list = screen.getByTestId('recipe-ingredients');
  await expect(list).toContainText('caster sugar');
  await expect(list).toContainText('¾ tablespoon');
  expect((await pictures(browser, '[data-testid="recipe-ingredients"]')).slice(1, 3))
    .toEqual(['/icons/white-sugar.webp', '/icons/lemons.webp']);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const [first, , dusting] = await cookedSteps(browser, screen, 3);
  expect(first).toEqual({
    says: 'Beat 1 cup butter with half the caster sugar (⅜ tablespoon) until very pale.',
    uses: ['1 cup butter, unsalted, softened', '⅜ tablespoon caster sugar'],
  });
  expect(dusting.uses).toEqual(['flour']);
});

test('Nothing changes until I press Save, and I can cancel.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await keptAndOpen(app, browser, screen);
  const before = await stored(browser);
  const change = async () => {
    await screen.getByLabel('Title').fill('Something else');
    await under(browser, butter, 'Amount').fill('9');
    await screen.getByLabel('Step 1', { exact: true }).fill('Do something else.');
  };
  const unchanged = async () => {
    await expect(screen.getByLabel('Title')).toHaveValue(SAMPLE_RECIPE.title);
    await expect(under(browser, butter, 'Amount')).toHaveValue('1');
    await expect(screen.getByLabel('Step 1', { exact: true })).toHaveValue(beat);
    expect(await stored(browser)).toBe(before);
  };

  await edit(screen);
  await change();
  expect(await stored(browser)).toBe(before);
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect(screen.getByTestId('recipe-title')).toContainText(SAMPLE_RECIPE.title);
  await edit(screen);
  await unchanged();

  // Leaving the page without Save.
  await change();
  await browser.locator('a[href="/recipes"]').first().click();
  await browser.waitForURL(/\/recipes$/);
  await browser.locator(`a:has-text("${SAMPLE_RECIPE.title}")`).first().click();
  await edit(screen);
  await unchanged();

  await screen.getByLabel('Title').fill('  ');
  await screen.getByRole('button', { name: 'Save' }).click();
  await expect(browser.locator('[role="alert"]:has-text("A recipe needs a title.")')).toBeVisible();
  expect(await stored(browser)).toBe(before);
});
