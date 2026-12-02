import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { STRANGER, recordRecipeEvents, resetHousehold } from './household';

// The household gate. These two tests never write, so they run on the emulators
// alone; a preview has no emulators, which is why they are household-only.

test.beforeEach(async () => {
  await resetHousehold();
});

test('a signed-out browser sees only the sign-in, on every recipe page', { tags: ['household'] }, async ({ app, screen }) => {
  const paths = ['/recipes', '/recipes/new', '/recipes/some-id'];
  const seen = [];
  for (const path of paths) {
    await app.open(path);
    await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    seen.push({
      path,
      privateNotice: await screen.getByText(/The recipe library is private to the household/).isVisible(),
      titleField: await screen.getByLabel('Recipe Title').count(),
      search: await screen.getByLabel('Search your collection').count(),
      testUserEmail: await screen.getByLabel('Test user email').count(),
    });
  }
  expect(seen).toEqual(paths.map(path => ({ path, privateNotice: true, titleField: 0, search: 0, testUserEmail: 0 })));
});

test('a Google account outside the household is turned away and signed out', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await browser.waitForPopup(() => screen.getByRole('button', { name: 'Sign in with Google' }).click());
  await browser.locator('#add-account-button button').click();
  await browser.locator('#email-input').fill(STRANGER);
  const events = await recordRecipeEvents(browser);
  await browser.locator('#sign-in').click();

  await expect(screen.getByText(new RegExp(`${STRANGER} is not part of this household`))).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Use another Google account' })).toBeVisible();
  const search = await screen.getByLabel('Search your collection').count();
  const event = events.find(recorded => recorded.action === 'sign-in');

  await browser.reload();
  await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  expect({ search, event }).toEqual({ search: 0, event: { action: 'sign-in', outcome: 'turned-away' } });
});
