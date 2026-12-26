import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { emptyLibrary, enter } from './library';

test.beforeEach(emptyLibrary);

test('Settings is on the toolbar, and Icons to make is inside it.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await app.open('/recipes');
  await expect(browser.locator('section[aria-label="Recipe library"]')).toBeVisible();
  await expect(browser.locator('main a[href="/icons-todo"]')).toHaveCount(0);
  await browser.locator('header nav[aria-label="Main"] a:text-is("Settings")').click();
  await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await screen.getByRole('link', { name: 'Icons to make' }).click();
  await expect(screen.getByRole('heading', { name: 'Icons to make' })).toBeVisible();
});
