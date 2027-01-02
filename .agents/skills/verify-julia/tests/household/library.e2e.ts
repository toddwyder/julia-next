import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { fillRecipeForm } from './form';
import { KATINA, TODD, firestoreDocuments, recordRecipeEvents, resetHousehold, rows, shownText, signIn, signOut, storedRecipeCount, signInThroughPopup } from './household';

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
  await signInThroughPopup(browser, TODD);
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
  await signInThroughPopup(browser, KATINA);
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
  await signInThroughPopup(browser, TODD);
  const event = events.find(recorded => recorded.action === 'move');

  await expect(rows(browser)).toHaveCount(2);
  const titles = await rows(browser).getByRole('link').allTextContents();
  const browserCopy = await browser.evaluate(key => window.localStorage.getItem(key), LIBRARY_KEY);
  const stored = await storedRecipeCount();

  await signOut(browser);
  await signInThroughPopup(browser, KATINA);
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


test('a recipe entered through Add recipe cooks and resumes without changing either household recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport({ width: 390, height: 844 });
  await signIn(browser, TODD);
  await save(app, browser, screen, TYPED);
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const writtenAddress = new URL(await browser.url()).pathname;
  await save(app, browser, screen, { title: 'Empty instructions', ingredients: '2 lemons', steps: '\n \t\n' });
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  const emptyAddress = new URL(await browser.url()).pathname;
  await expect(screen.getByRole('button', 'Start cooking')).toHaveCount(0);
  const records = async () => {
    const response = await fetch(`${firestoreDocuments()}/recipes?pageSize=1000`, { headers: { Authorization: 'Bearer owner' } });
    expect(response.ok).toBe(true);
    return (await response.json()).documents.map(doc => ({ name: doc.name, fields: doc.fields })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const storedBefore = await records();
  await app.open('/recipes');
  await expect(rows(browser)).toHaveCount(2);
  await screen.getByLabel('Search your collection').fill('coq au vin');
  await rows(browser).getByRole('link').click();
  await expect(screen.getByTestId('recipe-title')).toBeVisible();
  expect(await shownText(browser)).toEqual(TYPED);
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 1 of 3');
  await expect(screen.getByRole('region', 'Step 1')).toContainText('Brown the bird in 2 tbsp butter.');
  await expect(screen.getByRole('button', 'Previous')).toBeDisabled();
  await screen.getByRole('button', 'Next').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  expect(await browser.evaluate(() => document.querySelector('section[aria-current="step"] p').textContent)).toBe('\tSimmer 40 minutes.');
  await browser.locator('details summary').tap();
  await expect(screen.getByTestId('recipe-ingredients')).toBeVisible();
  expect(await browser.evaluate(() => document.querySelector('[data-testid="recipe-ingredients"]').textContent)).toBe(TYPED.ingredients);
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  await browser.locator('details summary').tap();
  await screen.getByRole('button', 'Next').tap();
  await expect(screen.getByRole('region', 'Step 3')).toContainText('Rest, then carve.');
  await expect(screen.getByRole('button', 'Next')).toBeDisabled();
  await screen.getByRole('button', 'Previous').tap();
  await app.screenshot('household-written-cook');
  await screen.getByRole('button', 'Exit cooking').tap();
  expect(await shownText(browser)).toEqual(TYPED);
  await app.open(emptyAddress);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Empty instructions');
  await expect(screen.getByRole('button', 'Start cooking')).toHaveCount(0);
  await app.open(writtenAddress);
  await browser.reload();
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  await screen.getByRole('button', 'Exit cooking').tap();
  expect(await shownText(browser)).toEqual(TYPED);
  expect(await records()).toEqual(storedBefore);
});
