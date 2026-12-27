import { expect, test } from 'e2e';
import { resetHousehold, signIn, TODD } from './household.ts';

test.beforeEach(resetHousehold);

test('the server takes a signed-in browser\'s report and refuses a garbage token', { tags: ['household'] }, async ({ browser }) => {
  const answered: number[] = [];
  await browser.route(/\/api\/recipe-events$/, async route => {
    const response = await route.fetch();
    answered.push(response.status);
    await route.fulfill({ status: response.status, headers: response.headers, body: await response.body() });
  });
  await signIn(browser, TODD);
  await expect.poll(() => answered, { timeout: 60_000 }).toEqual([204]);

  await browser.unroute(/\/api\/recipe-events$/);
  const refused = await browser.evaluate(async () => (await fetch('/api/recipe-events', {
    method: 'POST', headers: { Authorization: 'Bearer garbage' }, body: '{"action":"save","outcome":"ok"}',
  })).status);
  expect(refused).toBe(401);
});
