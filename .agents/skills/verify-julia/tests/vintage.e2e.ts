import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

// Expected values are read off the running Apothecary screens: sage #667253,
// ink #2E2119, and the IM Fell English / Libre Caslon Text pair.
const readStyles = (browser, selectors) => browser.evaluate(entries => Object.fromEntries(entries.map(([name, selector]) => {
  const element = document.querySelector(selector);
  if (!element) return [name, null];
  const computed = getComputedStyle(element);
  return [name, {
    color: computed.color,
    background: computed.backgroundColor,
    font: computed.fontFamily.split(',')[0].replaceAll(/["']/g, '').trim(),
  }];
})), Object.entries(selectors));

test('the design fonts are loaded, not only named', async ({ app, browser }) => {
  await app.open('/recipes');
  await expect(browser.locator('#library-search')).toBeVisible();
  await expect.poll(async () => {
    const loaded = await browser.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replaceAll(/["']/g, ''));
    });
    return ['IM Fell English', 'IM Fell English SC', 'Libre Caslon Text'].filter(family => !loaded.includes(family));
  }, { timeout: 15_000 }).toEqual([]);
});

test('the library uses the Apothecary masthead, paper, search and heading fonts', async ({ app, browser }) => {
  await app.open('/recipes');
  await expect(browser.locator('#library-search')).toBeVisible();
  await expect.poll(() => readStyles(browser, {
    header: 'header',
    main: 'main',
    heading: 'main h1',
    navLibrary: 'header nav a[href="/recipes"]',
    search: '#library-search',
  }), { timeout: 15_000 }).toMatchObject({
    header: { background: 'rgb(102, 114, 83)' },
    main: { color: 'rgb(46, 33, 25)', font: 'Libre Caslon Text' },
    heading: { font: 'Libre Caslon Text' },
    navLibrary: { color: 'rgb(246, 241, 230)', font: 'IM Fell English SC' },
    search: { color: 'rgb(46, 33, 25)', font: 'Libre Caslon Text' },
  });
  await app.screenshot('vintage-library');
});

test('a recipe page uses Apothecary type for its title, headings, body and back link', async ({ app, browser }) => {
  await app.open('/recipes/demo-crackers');
  await expect(browser.locator('[data-testid="recipe-title"]')).toBeVisible();
  await expect.poll(() => readStyles(browser, {
    title: '[data-testid="recipe-title"]',
    section: '#ingredients-heading',
    ingredientRow: '[data-testid="recipe-ingredients"] li',
    instruction: '[data-testid="recipe-steps"] section p',
    backLink: 'main a[href="/recipes"]',
  }), { timeout: 15_000 }).toMatchObject({
    title: { color: 'rgb(46, 33, 25)', font: 'IM Fell English' },
    section: { color: 'rgb(102, 114, 83)', font: 'IM Fell English SC' },
    ingredientRow: { color: 'rgb(46, 33, 25)', font: 'Libre Caslon Text' },
    instruction: { color: 'rgb(46, 33, 25)', font: 'Libre Caslon Text' },
    backLink: { color: 'rgb(90, 62, 46)', font: 'IM Fell English SC' },
  });
  await app.screenshot('vintage-recipe');
});
