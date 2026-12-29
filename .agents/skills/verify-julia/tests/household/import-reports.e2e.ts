import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { TODD, recordRecipeEvents, resetHousehold, signIn } from './household.ts';

const BOX = 'Paste a link, or the recipe’s text';

// The test's own recipe site, read only while the app runs against the emulators.
let server: Server;
let site: string;
test.beforeEach(async () => {
  await resetHousehold();
  server = createServer((request, response) => {
    // Never answered, so the server's time for a site runs out.
    if (request.url === '/slow') return;
    const status = request.url === '/refused' ? 402 : request.url === '/gone' ? 404 : 200;
    response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<p>A page with no recipe on it.</p>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  server.closeAllConnections();
  server.close();
});

test('every pasted link that gives no recipe says why and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  const reported = () => events.filter(event => event.action === 'import').map(event => `${event.outcome} ${event.code}`);
  const expected: string[] = [];
  async function fails(link: string, message: string, report: string) {
    await app.open('/recipes/import');
    await screen.getByLabel(BOX).fill(link);
    await screen.getByRole('button', { name: 'Read recipe' }).click();
    await expect(screen.getByRole('alert').filter({ hasText: message })).toBeVisible({ timeout: 60_000 });
    expected.push(report);
    await expect.poll(reported).toEqual(expected);
  }

  await fails(`${site}/refused`, '127.0.0.1 blocks links.', 'turned-away blocked');
  await expect(screen.getByRole('alert').filter({ hasText: '127.0.0.1 blocks links.' })).toContainText('On a computer, open the recipe page and press the Send to Julia button. You get the button in Settings, under Browser button.');
  await fails(`${site}/gone`, 'Julia found no page at that link.', 'turned-away not-found');
  await fails(`${site}/slow`, '127.0.0.1 took too long to answer.', 'turned-away timeout');
  await fails(`${site}/plain`, 'could not pick out a recipe.', 'turned-away no-recipe');
  await fails('http://10.0.0.1/recipe', 'Julia cannot open that link.', 'turned-away bad-address');

  // The request never reaches the server.
  await browser.route(/\/api\/recipe-import$/, route => route.abort());
  await fails(`${site}/refused`, 'Julia could not read that link just now.', 'failed request-failed');
  await browser.unroute(/\/api\/recipe-import$/);
});
