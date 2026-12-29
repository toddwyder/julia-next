import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BOX, emptyLibrary, enter, keep, keptCount } from '../decisions/library';
import { TODD, openSignInPopup, recordRecipeEvents } from './household';

const PAGE = `<!doctype html><title>Kitchen</title><h1>Shared Stew</h1><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Recipe', name: 'Shared Stew',
  recipeIngredient: ['3 cups water', '1 teaspoon salt'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Boil the water with the salt.' }],
})}</script>`;

// The test's own recipe site, read only while the app runs against the emulators.
let server: Server;
let site: string;
test.beforeEach(async () => {
  await emptyLibrary();
  server = createServer((request, response) => {
    const status = request.url === '/refused' ? 402 : 200;
    response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(request.url === '/stew' ? PAGE : '<p>A page with no recipe on it.</p>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  server.closeAllConnections();
  server.close();
});

/** The address Android opens Julia at. Chrome sends a page's link as the share's text. */
const shared = (words: string, title = 'A page') => `/recipes/import?${new URLSearchParams({ 'shared-title': title, 'shared-text': words })}`;
const about = (events: { action: string }[]) => () => events.filter(event => ['share', 'import'].includes(event.action));

test('A shared recipe page opens on the review step, is saved only by Keep, and a second share says it is already kept.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await enter(browser);

  await app.open(shared(`${site}/stew`));
  await expect(screen.getByLabel('Title')).toHaveValue('Shared Stew');
  await expect(screen.getByLabel('Web link')).toHaveValue(`${site}/stew`);
  // The share is off the address, so a reload brings back this review and reads nothing again.
  expect(await browser.evaluate(() => location.search)).toBe('');
  expect(await keptCount(browser)).toBe(0);
  await keep(browser, screen);
  expect(await keptCount(browser)).toBe(1);

  await app.open(shared(`Shared Stew ${site}/stew`));
  await expect(screen.getByRole('button', { name: 'Read the link again anyway' })).toBeVisible();
  expect(await keptCount(browser)).toBe(1);
  await expect.poll(about(events)).toEqual([
    { action: 'share', outcome: 'ok', code: 'review' },
    { action: 'import', outcome: 'ok' },
    { action: 'share', outcome: 'ok', code: 'already-kept' },
  ]);
});

test('A share Julia cannot read says so, saves nothing and logs the failure.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await enter(browser);
  const says = async (address: string, words: string) => {
    await app.open(address);
    await expect(screen.getByRole('alert').filter({ hasText: words })).toBeVisible({ timeout: 60_000 });
  };

  await says(shared(`${site}/plain`), 'could not pick out a recipe.');
  await says(shared(`${site}/refused`), '127.0.0.1 blocks links.');
  await expect(screen.getByRole('link', { name: `${site}/refused`, exact: false })).toBeVisible();
  await says(shared('just some words'), 'Julia found no web link in what was shared');
  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"status":"failed"}' }));
  await says(shared(`${site}/stew`), 'Julia could not read that link just now');
  // The link stays in the box, to press Read recipe again.
  await expect(screen.getByLabel(BOX)).toHaveValue(`${site}/stew`);

  expect(await keptCount(browser)).toBe(0);
  await expect.poll(about(events)).toEqual([
    { action: 'share', outcome: 'turned-away', code: 'no-recipe' },
    { action: 'share', outcome: 'turned-away', code: 'blocked' },
    { action: 'share', outcome: 'turned-away', code: 'no-link' },
    { action: 'share', outcome: 'failed', code: 'failed' },
  ]);
});

test('A share while signed out goes through sign-in and lands on the review step.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await app.open(shared(`${site}/stew`));
  await openSignInPopup(browser);
  await browser.locator('#email-input').fill(TODD);
  await browser.locator('#sign-in').tap();
  await expect(screen.getByLabel('Title')).toHaveValue('Shared Stew', { timeout: 60_000 });
  expect(await keptCount(browser)).toBe(0);
});
