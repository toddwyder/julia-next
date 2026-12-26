import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { KATINA, TODD, readingSettled, recordRecipeEvents, resetHousehold, rows, signIn, signOut, storedRecipeCount } from './household';

const BOX = 'Paste a link, or the recipe’s text';
const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;
const TEXT = 'Lantern Loaf\nIngredients\n3 cups flour\n1 teaspoon salt\nMethod\nKnead the dough.\nBake until golden.';
const recipe = {
  '@context': 'https://schema.org', '@type': 'Recipe', name: 'Moonbean Stew', recipeYield: '4 servings', totalTime: 'PT25M',
  recipeIngredient: ['2 cups moonbeans', '1 small onion'],
  recipeInstructions: [{ '@type': 'HowToStep', text: 'Soften the onion.' }, { '@type': 'HowToStep', text: 'Simmer the moonbeans.' }],
};

// The test's own recipe site. The app reads 127.0.0.1 only while it runs
// against the emulators, as it does here.
let server;
let site;
let requests;
test.beforeEach(async () => {
  await resetHousehold();
  requests = [];
  server = createServer((request, response) => {
    requests.push(request.url);
    response.writeHead(request.url.startsWith('/stew') ? 200 : 402, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body>Kitchen</body></html>`);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${server.address().port}`;
});
test.afterEach(async () => {
  server.closeAllConnections();
  server.close();
});

async function read(app, screen, pasted) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(pasted);
  await screen.getByRole('button', { name: 'Read recipe' }).click();
}

test('a link is read, kept and seen by the other member, and the same link opens the recipe already there', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  await read(app, screen, `${site}/stew`);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
  await expect(screen.getByLabel('Title')).toHaveValue('Moonbean Stew');
  await expect(screen.getByLabel('Serves or makes')).toHaveValue('4 servings');
  await expect(screen.getByLabel('Total time in minutes')).toHaveValue('25');
  expect(await storedRecipeCount()).toBe(0);
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Moonbean Stew');

  await signOut(browser);
  await signIn(browser, KATINA);
  await expect(rows(browser)).toHaveCount(1);
  await expect(rows(browser).first()).toContainText('25 min · serves 4');
  await expect(rows(browser).first()).toContainText('127.0.0.1');

  const before = requests.length;
  await read(app, screen, `${site}/stew/?utm_source=mail#comments`);
  await expect(screen.getByText('You already have this: Moonbean Stew')).toBeVisible();
  expect(requests.length).toBe(before);
  await screen.getByRole('link', { name: 'Open the recipe you have' }).click();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Moonbean Stew');
  expect({ stored: await storedRecipeCount(), events: events.filter(event => event.action === 'import') })
    .toEqual({ stored: 1, events: [{ action: 'import', outcome: 'ok' }] });
});

test('a site that refuses the link leads to pasting, and the pasted recipe keeps the link', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, `${site}/refused`);
  const alert = screen.getByRole('alert').filter({ hasText: 'This site does not let Julia read its recipes.' });
  await expect(alert).toContainText('Open the recipe, select the whole page, copy it, and paste it here.');
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  await expect(screen.getByLabel(BOX)).toBeFocused();
  await expect(screen.getByText(/Link kept for this recipe/)).toContainText(`${site}/refused`);
  await app.screenshot('household-import-refused');

  await screen.getByLabel(BOX).fill(TEXT);
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(browser.locator('article').getByRole('link', { name: /127\.0\.0\.1/ })).toHaveAttribute('href', `${site}/refused`);
  await app.screenshot('household-import-recipe');
});

test('opening Import from the Library starts with an empty box, not the recipe left half done', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, TEXT);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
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
  expect(await storedRecipeCount()).toBe(0);
});

test('a page reloaded mid-import brings the review back, and a fresh load of Import does not', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, TEXT);
  await screen.getByLabel('Title').fill('Lantern Loaf, Half Done');
  await browser.reload();
  await expect(screen.getByLabel('Title')).toHaveValue('Lantern Loaf, Half Done');

  // Leaving by a full page load runs no cleanup, so arriving has to forget it.
  await app.open('/recipes');
  await browser.reload();
  await screen.getByRole('link', { name: 'Import' }).first().click();
  await expect(screen.getByLabel(BOX)).toHaveValue('');

  await screen.getByLabel(BOX).fill(TEXT);
  await app.open('/recipes');
  await app.open('/recipes/import');
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  expect(await storedRecipeCount()).toBe(0);
});

test('two Keep submissions in one task store one recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, TEXT);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
  await readingSettled(browser);
  await browser.evaluate(() => {
    const form = document.querySelector('form');
    form.requestSubmit();
    form.requestSubmit();
    return 'submitted twice';
  });
  await browser.waitForURL(KEPT);
  expect(await storedRecipeCount()).toBe(1);
});

test('a Keep that cannot reach the library says so, is reported, and stores one recipe when pressed again', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  await read(app, screen, TEXT);
  await screen.getByLabel('Title').fill('Lantern Loaf, Corrected');
  await readingSettled(browser);
  await browser.route('http://127.0.0.1:8080/**', route => route.abort());
  await screen.getByRole('button', { name: 'Keep' }).click();
  await expect(screen.getByText(/Julia could not keep this recipe/)).toBeVisible({ timeout: 60_000 });
  await expect(screen.getByLabel('Title')).toHaveValue('Lantern Loaf, Corrected');

  await browser.unroute('http://127.0.0.1:8080/**');
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  expect({ stored: await storedRecipeCount(), outcomes: events.filter(event => event.action === 'import').map(({ outcome }) => outcome) })
    .toEqual({ stored: 1, outcomes: ['failed', 'ok'] });
});
