import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { keep, review } from '../decisions/library';
import { TODD, recordRecipeEvents, resetHousehold, signIn } from './household';

test.beforeEach(resetHousehold);

// The test browser refuses a real screen lock, so it is given stand-ins, and each is kept so the
// test can ask whether the page still holds it. A real Chrome drive is the card's proof.
const watchLocks = browser => browser.evaluate(() => {
  const given = [];
  Object.assign(window, { given });
  navigator.wakeLock.request = async () => {
    const lock = { released: false, release: async () => { lock.released = true; } };
    given.push(lock);
    return lock as any;
  };
});
const locks = browser => browser.evaluate(() => (window as any).given.map(lock => lock.released ? 'released' : 'held'));
// A test browser cannot switch apps, so the page is told it was hidden and then seen again. Real
// Chrome lets go of the lock itself when hidden, which is done here by hand.
const see = (browser, state) => browser.evaluate(async state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  if (state === 'hidden') await Promise.all((window as any).given.map(lock => lock.release()));
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

async function keptRecipe(app, browser, screen) {
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await keep(browser, screen);
  await expect(screen.getByRole('button', { name: 'Start cooking' })).toBeVisible();
}

test('the screen is held in cook mode only, and again after the page was hidden', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await keptRecipe(app, browser, screen);
  await watchLocks(browser);
  expect(await locks(browser)).toEqual([]);

  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect.poll(() => locks(browser)).toEqual(['held']);
  await see(browser, 'hidden');
  await see(browser, 'visible');
  await expect.poll(() => locks(browser)).toEqual(['released', 'held']);

  await screen.getByRole('button', { name: 'Exit cooking' }).click();
  await expect.poll(() => locks(browser)).toEqual(['released', 'released']);
  await see(browser, 'hidden');
  await see(browser, 'visible');
  expect(await locks(browser)).toEqual(['released', 'released']);

  // Leaving for another page without closing cook mode lets go too.
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect.poll(() => locks(browser)).toEqual(['released', 'released', 'held']);
  await screen.getByRole('link', { name: '← Library' }).click();
  await expect.poll(() => locks(browser)).toEqual(['released', 'released', 'released']);
});

test('a refused lock is reported and cooking carries on', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const answered: number[] = [];
  await browser.route(/\/api\/recipe-events$/, async route => {
    const response = await route.fetch();
    if (JSON.parse(route.request.postData ?? '{}').action === 'wake-lock') answered.push(response.status);
    await route.fulfill({ status: response.status, headers: response.headers, body: await response.body() });
  });
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await browser.evaluate(() => {
    navigator.wakeLock.request = async () => { throw new DOMException('refused', 'NotAllowedError'); };
  });
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect.poll(() => reported.filter((event: any) => event.action === 'wake-lock')).toEqual([{ action: 'wake-lock', outcome: 'failed', code: 'notallowederror' }]);
  await expect.poll(() => answered).toEqual([204]);
  await expect(browser.locator('section[aria-label="Step 1"]')).toBeVisible();
  await expect(browser.locator('main [role="alert"]')).toHaveCount(0);
});

test('a browser with no wake lock cooks as before and reports nothing', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await browser.evaluate(() => {
    delete (Navigator.prototype as any).wakeLock;
    const seen: string[] = [];
    Object.assign(window, { seen });
    window.addEventListener('error', event => seen.push(event.message));
    window.addEventListener('unhandledrejection', event => seen.push(String(event.reason)));
  });
  expect(await browser.evaluate(() => 'wakeLock' in navigator)).toBe(false);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect(browser.locator('section[aria-label="Step 1"]')).toBeVisible();
  await screen.getByRole('button', { name: 'Next' }).click();
  await expect(browser.locator('section[aria-label="Step 2"]')).toBeVisible();
  await screen.getByRole('button', { name: 'Exit cooking' }).click();
  expect(await browser.evaluate(() => (window as any).seen)).toEqual([]);
  expect(reported.filter((event: any) => event.action === 'wake-lock')).toEqual([]);
});
