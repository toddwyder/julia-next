import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { KEPT, cookedSteps, keep, review } from '../decisions/library';
import { TODD, resetHousehold, signIn, storedRecipes } from './household';

test.beforeEach(resetHousehold);

const title = screen => screen.getByTestId('recipe-title');

test('a new title leaves the rest as stored, and a step rewritten to dust shows no amount', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading')).toBeVisible();
  await keep(browser, screen);
  const [kept] = await storedRecipes();
  const save = async () => {
    await screen.getByRole('button', { name: 'Save' }).click();
    await browser.waitForURL(KEPT);
  };

  await screen.getByRole('link', { name: 'Edit' }).click();
  await screen.getByLabel('Title').fill('Shortbread');
  await save();
  await expect(title(screen)).toContainText('Shortbread');
  const [retitled] = await storedRecipes();
  expect({ ...retitled.fields, title: kept.fields.title }).toEqual(kept.fields);

  await screen.getByRole('link', { name: 'Edit' }).click();
  await screen.getByLabel('Step 1', { exact: true }).fill('Grease the pan with butter.');
  await save();
  await expect(title(screen)).toContainText('Shortbread');
  await browser.reload();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  const [first] = await cookedSteps(browser, screen, 1);
  expect(first).toEqual({ says: 'Grease the pan with butter.', uses: ['butter'] });
});
