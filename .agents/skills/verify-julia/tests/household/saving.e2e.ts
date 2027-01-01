import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { TEST_EMAIL } from '../../../../../lib/test-household.ts';
import { fillRecipeForm } from './form';
import { TODD, firestoreDocuments, firestoreOrigin, resetHousehold, rows, signIn, storedRecipeCount } from './household';

const A = { title: 'Coq au Vin', ingredients: '1 chicken', steps: 'Simmer.' };
const TYPED = {
  title: "  Grandmère's Coq au Vin  ",
  ingredients: '  2 tbsp butter\n\n1 free-range chicken\n  12 shallots  \n',
  steps: '  Brown the bird in the butter.\n\n\tSimmer 40 minutes.\n  Rest, then carve.\n',
};
const SAVED = /\/recipes\/(?!new$)[^/]+$/;

test.beforeEach(async () => {
  await resetHousehold();
});

test('the test account types in a recipe with servings and time, and it lands in its own library only', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const owner = { Authorization: 'Bearer owner' };
  const listed = await fetch(`${firestoreDocuments()}/testHousehold/members`, {
    method: 'PATCH', headers: owner, body: JSON.stringify({ fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } }),
  });
  expect(listed.status).toBe(200);
  await signIn(browser, TEST_EMAIL);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, A);
  await screen.getByLabel('Servings').fill('4');
  await screen.getByLabel('Total time').fill('1:30');

  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await browser.waitForURL(SAVED);
  await expect(screen.getByTestId('recipe-title')).toContainText(A.title);
  await expect(screen.getByText('90 min')).toBeVisible();
  await expect(screen.getByText('Serves 4')).toBeVisible();

  const own = await (await fetch(`${firestoreDocuments()}/testRecipes`, { headers: owner })).json();
  expect(own.documents.map(({ fields }) => [fields.title.stringValue, fields.yield.stringValue, fields.totalMinutes.integerValue])).toEqual([[A.title, '4', '90']]);
  const index = await (await fetch(`${firestoreDocuments()}/testRecipeIndex/all`, { headers: owner })).json();
  expect(Object.keys(index.fields.v.mapValue.fields)).toEqual([own.documents[0].name.split('/').pop()]);
  expect(await storedRecipeCount()).toBe(0);
});

test('Cancel adds nothing', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, TYPED);

  await screen.getByRole('link', { name: 'Cancel' }).click();
  await browser.waitForURL(/\/recipes$/);

  await expect(screen.getByText('Your library is empty.')).toBeVisible();
  expect(await storedRecipeCount()).toBe(0);
});

test('two Save submissions in one task store one recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, A);

  await browser.evaluate(() => {
    const form = document.querySelector('form');
    form.requestSubmit();
    form.requestSubmit();
    return 'submitted twice';
  });
  await browser.waitForURL(SAVED);

  await app.open('/recipes');
  await expect(rows(browser)).toHaveCount(1);
  expect(await storedRecipeCount()).toBe(1);
});

test('a double click on Save stores one recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, A);

  await screen.getByRole('button', { name: 'Save Recipe' }).dblclick();
  await browser.waitForURL(SAVED);

  await app.open('/recipes');
  await expect(rows(browser)).toHaveCount(1);
  expect(await storedRecipeCount()).toBe(1);
});

test('a save that cannot reach the library says so, keeps the form, and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, A);

  await browser.route(`${firestoreOrigin()}/**`, route => route.abort());
  const reported = browser.waitForRequest(request => request.url.endsWith('/api/recipe-events'), { timeout: 60_000 });
  await screen.getByRole('button', { name: 'Save Recipe' }).click();

  await expect(screen.getByText(/Julia could not save this recipe/)).toBeVisible({ timeout: 60_000 });
  const event = JSON.parse((await reported).postData ?? '{}');
  const stayed = (await browser.url()).endsWith('/recipes/new');
  const kept = await screen.getByLabel('Recipe Title').inputValue();

  await browser.unroute(`${firestoreOrigin()}/**`);
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await browser.waitForURL(SAVED);

  expect({ event: { action: event.action, outcome: event.outcome }, stayed, kept, stored: await storedRecipeCount() })
    .toEqual({ event: { action: 'save', outcome: 'failed' }, stayed: true, kept: A.title, stored: 1 });
});
