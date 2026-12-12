import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { fillRecipeForm } from './form';
import { KATINA, TODD, recordRecipeEvents, resetHousehold, rows, shownText, signIn, signOut, storedRecipeCount } from './household';

const LIBRARY_KEY = 'julia.recipes.v1';
const SAVED = /\/recipes\/(?!new$)[^/]+$/;
const A = { title: 'Coq au Vin', ingredients: '1 chicken', steps: 'Simmer.' };
const B = { title: 'Lemon Drizzle Cake', ingredients: '2 lemons', steps: 'Bake.' };
const TYPED = {
  title: "  Grandmère's Coq au Vin  ",
  ingredients: '  2 tbsp butter\n\n1 free-range chicken\n  12 shallots  \n',
  steps: '  Brown the bird in the butter.\n\n\tSimmer 40 minutes.\n  Rest, then carve.\n',
};

async function save(app, browser, screen, fields) {
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, fields);
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await browser.waitForURL(SAVED);
}

test.beforeEach(async () => {
  await resetHousehold();
});

test('a saved recipe survives a reload, shows the typed text exactly, and opens for the other member', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await save(app, browser, screen, TYPED);
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const saved = await shownText(browser);
  const address = new URL(await browser.url()).pathname;

  await browser.reload();
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const reloaded = await shownText(browser);

  await app.open('/recipes');
  await expect(rows(browser)).toHaveCount(1);
  await screen.getByLabel('Search your collection').fill('COQ AU');
  await expect(rows(browser)).toHaveCount(1);
  await rows(browser).getByRole('link').click();
  await browser.waitForURL(SAVED);
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const found = await shownText(browser);

  // e2e gives a test one browser context, so the other member arrives by signing
  // in after Todd signs out. Two tabs at once are proven in verify-recipes-formally.
  await signOut(browser);
  await signIn(browser, KATINA);
  await expect(rows(browser)).toHaveCount(1);
  await app.open(address);
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const otherMember = await shownText(browser);

  expect({ saved, reloaded, found, otherMember }).toEqual({ saved: TYPED, reloaded: TYPED, found: TYPED, otherMember: TYPED });
});

test('an empty library tells you to use Add recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes');
  await expect(screen.getByText('Use Add recipe to save your first recipe.')).toBeVisible();
  const text = await browser.evaluate(() => document.body.innerText);
  await app.screenshot('household-empty-library');
  expect(text).not.toMatch(/manual entry/i);
});

test('an empty search lists recipes alphabetically', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await save(app, browser, screen, A);
  await save(app, browser, screen, B);

  await app.open('/recipes');
  await expect(rows(browser)).toHaveCount(2);
  const titles = await rows(browser).getByRole('link').allTextContents();
  expect({ titles, stored: await storedRecipeCount() }).toEqual({ titles: [A.title, B.title], stored: 2 });
});

test('recipes kept in this browser move to the household library on sign-in and leave the browser', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const kept = [
    { id: 'kept-2', title: 'Shortbread', ingredients: 'butter\nsugar\nflour\n', steps: 'Bake low.', createdAt: '2026-10-20T09:00:00.000Z' },
    { id: 'kept-1', title: 'Pea Soup', ingredients: 'peas', steps: 'Simmer.', createdAt: '2026-10-10T09:00:00.000Z' },
  ];
  await app.open('/');
  await browser.evaluate(([key, recipes]) => window.localStorage.setItem(key, JSON.stringify({ version: 1, recipes })), [LIBRARY_KEY, kept]);

  const events = await recordRecipeEvents(browser);
  await signIn(browser, TODD);
  const event = events.find(recorded => recorded.action === 'move');

  await expect(rows(browser)).toHaveCount(2);
  const titles = await rows(browser).getByRole('link').allTextContents();
  const browserCopy = await browser.evaluate(key => window.localStorage.getItem(key), LIBRARY_KEY);
  const stored = await storedRecipeCount();

  await signOut(browser);
  await signIn(browser, KATINA);
  await app.open('/recipes/kept-2');
  await expect(screen.getByTestId('recipe-ingredients')).toBeVisible();
  const otherMember = await shownText(browser);

  expect({ event, titles, browserCopy, stored, otherMember }).toEqual({
    event: { action: 'move', outcome: 'ok', count: 2 },
    titles: ['Pea Soup', 'Shortbread'],
    browserCopy: null,
    stored: 2,
    otherMember: { title: 'Shortbread', ingredients: 'butter\nsugar\nflour\n', steps: 'Bake low.' },
  });
});
