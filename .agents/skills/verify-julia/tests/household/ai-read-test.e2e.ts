import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { STRANGER, TODD, openSignInPopup, resetHousehold, signIn } from './household';

// TEMPORARY household test page: pressing its button must always show
// something where the person who pressed it is looking.

const RUN = 'button:text("Run the test on 20 recipes"), button:text-is("Reading...")';
const WAIT = { timeout: 10_000 };

test.beforeEach(async () => {
  await resetHousehold();
});

/** A phone, scrolled so the button is the last thing on screen. */
async function openWithButtonAtTheFold(browser) {
  await browser.setViewport({ width: 390, height: 664 });
  await signIn(browser, TODD);
  await browser.goto('/ai-read-test');
  await browser.locator(RUN).waitFor();
  await browser.evaluate(() => [...document.querySelectorAll('button')]
    .find(button => button.textContent?.startsWith('Run the test'))?.scrollIntoView({ block: 'end' }));
}

/** A finger does not scroll first, and \`tap()\` would, so press in the page. */
const press = browser => browser.evaluate(() => [...document.querySelectorAll('button')]
  .find(button => button.textContent?.startsWith('Run the test'))?.click());

test('a member who presses the button sees the run start', { tags: ['household'] }, async ({ browser }) => {
  // Held open, so the run is still going while the page is read.
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await browser.route(/\/api\/ai-read-test$/, async route => {
    await held;
    await route.fulfill({ status: 504, body: '' });
  });
  await openWithButtonAtTheFold(browser);
  await press(browser);

  await expect(browser.locator('main [role="status"]')).toContainText('Reading... 0 of 20', WAIT);
  await expect(browser.locator('main [role="status"]')).toBeInViewport(WAIT);
  await expect(browser.locator('button:text-is("Reading...")')).toBeVisible(WAIT);
  release();
});

const FAILURES = [
  { name: 'an empty reply', answer: { status: 401, body: '' }, shows: 'HTTP 401' },
  { name: 'a reply that is not JSON', answer: { status: 502, body: '<html>Bad gateway</html>' }, shows: 'HTTP 502' },
  { name: 'a refusal with its own words', answer: { status: 503, contentType: 'application/json', body: '{"message":"The AI key is not set up."}' }, shows: 'The AI key is not set up. (HTTP 503)' },
  { name: 'a busy AI', answer: { status: 200, contentType: 'application/json', body: JSON.stringify({ total: 1, results: [{ title: 'Soup', lines: [], notRun: 'Google said it is busy', detail: '429 RESOURCE_EXHAUSTED' }] }) }, shows: 'HTTP 429 RESOURCE_EXHAUSTED' },
  { name: 'no connection', answer: null, shows: 'no HTTP status' },
];

for (const { name, answer, shows } of FAILURES) {
  test(`${name} ends in a red message on screen`, { tags: ['household'] }, async ({ browser }) => {
    await browser.route(/\/api\/ai-read-test$/, route => (answer ? route.fulfill(answer) : route.abort()));
    await openWithButtonAtTheFold(browser);
    await press(browser);

    const alert = browser.locator('main [role="alert"]');
    await expect(alert).toContainText(shows, WAIT);
    await expect(alert).toBeInViewport(WAIT);
  });
}

test('an account outside the household gets a plain message, not silence', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await app.open('/ai-read-test');
  await openSignInPopup(browser);
  await browser.locator('#email-input').fill(STRANGER);
  await browser.locator('#sign-in').click();

  await expect(screen.getByText(new RegExp(`${STRANGER} is not part of this household`))).toBeVisible(WAIT);
});
