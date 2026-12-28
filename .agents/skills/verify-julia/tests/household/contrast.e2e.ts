// Every main screen at phone width, in light and in dark: a screenshot of each,
// and axe-core's color-contrast rule (WCAG 2 AA) over the whole page. The
// screenshots land in the run's output folder beside the video.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { STRANGER, TODD, openSignInPopup, readingSettled, resetHousehold, signIn } from './household';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const PHONE = { width: 390, height: 844 };
const BOX = 'Paste a link, or the recipe’s text';
const PASTED = `Harbour Stew
Serves 4
Total time: 25 minutes

Ingredients
2 cups white beans, soaked
1 small onion, chopped
1 teaspoon salt

Method
Soften the onion in a wide pan.
Add the white beans and salt, and simmer until tender.
`;

test.beforeEach(async () => {
  await resetHousehold();
});

/**
 * Text on the page that axe says is below AA, and text it could not measure:
 * unmeasured is not passing. axe skips placeholders, so each empty field is
 * measured with its placeholder typed into it in the placeholder's own colour.
 * It skips lone symbols too, such as the minus on a button, unless told not to.
 */
const lowContrast = browser => browser.evaluate(async () => {
  await document.fonts.ready;
  // A panel still fading in is measured in its faded colour.
  await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished));
  const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[placeholder], textarea[placeholder]')]
    .filter(field => !field.value);
  for (const field of fields) {
    const { color, opacity } = getComputedStyle(field, '::placeholder');
    field.style.color = color;
    field.style.opacity = opacity;
    field.value = field.placeholder;
  }
  const axe = (window as any).axe;
  // configure replaces a check's options whole, so the others are carried over.
  const { options } = axe._audit.checks['color-contrast'];
  axe.configure({ checks: [{ id: 'color-contrast', options: { ...options, ignoreUnicode: false } }] });
  const { violations, incomplete } = await axe.run(document, { runOnly: ['color-contrast'] });
  for (const field of fields) {
    field.value = '';
    field.style.color = field.style.opacity = '';
  }
  return [...violations, ...incomplete].flatMap(rule => rule.nodes).map(node => {
    const { fgColor, bgColor, contrastRatio, expectedContrastRatio, messageKey } = node.any[0]?.data ?? {};
    return `${node.target.join(' ')}: ${contrastRatio ? `${contrastRatio}:1, needs ${expectedContrastRatio}, ${fgColor} on ${bgColor}` : `not measured (${messageKey})`}`;
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the main screens on a phone in ${colorScheme} have readable text`, { tags: ['household'] }, async ({ app, browser, screen }) => {
    const found: string[] = [];
    const check = async (name: string) => {
      for (const line of await lowContrast(browser)) found.push(`${name}: ${line}`);
      // The dev server's error badge is not part of the app and covers the bottom bar.
      await browser.evaluate(() => document.querySelector('nextjs-portal')?.remove());
      await app.screenshot(`${name}-${colorScheme}`);
    };
    await browser.addInitScript(AXE);
    await browser.setViewport(PHONE);
    await browser.emulateMedia({ colorScheme });

    await app.open('/');
    await expect(screen.getByText('what are we cooking today?')).toBeVisible();
    await check('home');
    await app.open('/recipes');
    await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    await check('sign-in');
    await openSignInPopup(browser);
    await browser.locator('#email-input').fill(STRANGER);
    await browser.locator('#sign-in').tap();
    await expect(screen.getByRole('alert').filter({ hasText: 'is not part of this household' })).toBeVisible();
    await check('sign-in-turned-away');

    await signIn(browser, TODD);
    await expect(screen.getByText('Your library is empty.')).toBeVisible();
    await check('library-empty');
    await app.open('/recipes/new');
    await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
    await check('add-recipe');
    await screen.getByRole('button', { name: 'Save Recipe' }).tap();
    await expect(screen.getByRole('alert').filter({ hasText: 'A recipe needs a title.' })).toBeVisible();
    await check('add-recipe-error');

    await app.open('/recipes/import');
    await expect(screen.getByLabel(BOX)).toBeVisible();
    await check('import');
    await screen.getByRole('button', { name: 'Read recipe' }).tap();
    await expect(screen.getByRole('alert').filter({ hasText: 'first' })).toBeVisible();
    await check('import-error');
    await screen.getByLabel(BOX).fill(PASTED);
    await screen.getByRole('button', { name: 'Read recipe' }).tap();
    await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
    await readingSettled(browser);
    await check('import-review');

    await screen.getByRole('button', { name: 'Keep' }).tap();
    await browser.waitForURL(/\/recipes\/(?!new$|import$)[^/]+$/);
    const recipe = await browser.evaluate(() => location.pathname);
    await expect(screen.getByTestId('recipe-title')).toHaveText('Harbour Stew');
    await check('recipe');
    await screen.getByRole('button', { name: 'Start cooking' }).tap();
    await expect(screen.getByRole('group', { name: 'Cook mode' })).toContainText('Step 1 of 2');
    await check('cook-mode');
    await browser.locator('details summary').tap();
    await expect(screen.getByTestId('recipe-ingredients')).toBeVisible();
    await check('cook-mode-ingredients');
    await screen.getByRole('button', { name: 'Next' }).tap();
    await expect(screen.getByRole('group', { name: 'Cook mode' })).toContainText('Step 2 of 2');
    await check('cook-mode-last-step');

    await app.open(`${recipe}/edit`);
    await expect(screen.getByRole('button', { name: 'Save' })).toBeVisible();
    await check('edit-recipe');
    await app.open('/recipes');
    await expect(browser.locator('ul[aria-label="Recipes"] li')).toHaveCount(1);
    await check('library');
    await screen.getByLabel('Search your collection').fill('nothing matches this');
    await expect(screen.getByText("I couldn't find that in my library.")).toBeVisible();
    await check('library-no-match');
    await app.open('/shopping');
    await expect(screen.getByText('Nothing on the list yet.')).toBeVisible();
    await check('shopping-empty');
    for (const name of ['Milk', 'Bananas']) {
      await screen.getByLabel('Add an item').fill(name);
      await screen.getByLabel('Add an item').press('Enter');
    }
    await screen.getByRole('checkbox', { name: 'Milk' }).tap();
    await expect(screen.getByRole('button', { name: 'Undo ticking Milk' })).toBeVisible();
    await check('shopping-undo');
    await expect(screen.getByRole('button', { name: 'Undo ticking Milk' })).toHaveCount(0);
    await browser.locator('main details summary').tap();
    await expect(screen.getByRole('checkbox', { name: 'Milk' })).toBeVisible();
    await check('shopping-done-open');
    await screen.getByRole('button', { name: 'Clear completed' }).tap();
    await expect(browser.locator('dialog[open]')).toBeVisible();
    await check('shopping-clear-dialog');
    await screen.getByRole('button', { name: 'Cancel' }).tap();
    await app.open('/settings');
    await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await check('settings');
    await app.open('/icons-todo');
    await expect(screen.getByRole('heading', { name: 'Icons to make' })).toBeVisible();
    await check('icons-to-make');

    expect(found).toEqual([]);
  });
}
