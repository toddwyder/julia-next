import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { review } from '../decisions/library';
import { RULES, TODD, firestoreDocuments, publishRules, resetHousehold, signIn } from './household';

// Each failure here is forced, and the server's answer to its report is recorded with it: 204 is
// the answer only when Axiom and Sentry, where they are set up, took it (JUL-508).

test.beforeEach(resetHousehold);
test.afterEach(() => publishRules(RULES));

async function reports(browser) {
  const sent: string[] = [];
  await browser.route(/\/api\/recipe-events$/, async route => {
    const response = await route.fetch();
    const { action, outcome, code } = JSON.parse(route.request.postData ?? '{}');
    sent.push(`${action} ${outcome} ${code} ${response.status}`);
    await route.fulfill({ status: response.status, headers: response.headers, body: await response.body() });
  });
  return sent;
}

test('a library that cannot be read is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  await publishRules(RULES.replace('allow read, delete: if isHousehold();\n      allow create: if isHousehold() && isCompleteRecipe(id);', 'allow create: if isHousehold() && isCompleteRecipe(id);'));
  await app.open('/recipes');
  await expect(screen.getByRole('alert').filter({ hasText: 'could not reach the recipe library' })).toBeVisible();
  await expect.poll(() => sent).toContain('load failed permission-denied 204');
});

test('a reading that never reaches the server is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  await browser.route(/\/api\/recipe-reading$/, route => route.abort());
  await review(app, screen, SAMPLE_RECIPE);
  await expect(screen.getByTestId('reading-problem')).toBeVisible();
  await expect.poll(() => sent).toContain('reading failed request-failed 204');

  await browser.unroute(/\/api\/recipe-reading$/);
  await browser.route(/\/api\/recipe-reading$/, route => route.fulfill({ status: 504, contentType: 'text/html', body: '<h1>Gateway Timeout</h1>' }));
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => sent).toContain('reading failed http-error 204');
});

test('a recipe screen that crashes says so and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  // A yield that is not words, which no screen of Julia's can write, breaks the page as it draws.
  const string = (stringValue: string) => ({ stringValue });
  const stored = await fetch(`${firestoreDocuments()}/recipes/broken`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { id: string('broken'), title: string('Broken'), ingredients: string('1 egg'), steps: string('Boil it.'), yield: { integerValue: '4' } } }),
  });
  expect(stored.status).toBe(200);
  await app.open('/recipes/broken');
  await expect(screen.getByRole('alert').filter({ hasText: 'This screen stopped working.' })).toBeVisible();
  await expect.poll(() => sent).toContain('screen failed recipes/typeerror 204');
});

test('a voice adding status that cannot be read is reported', { tags: ['household'] }, async ({ app, browser }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  await publishRules(RULES.replace('match /keepSync/status {\n      allow get: if isHousehold();', 'match /keepSync/status {\n      allow get: if false;'));
  await app.open('/settings/voice');
  await expect.poll(() => sent).toContain('keep-sync failed permission-denied 204');
});

test('a Google sign-in that did not finish is reported at the next one', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const sent = await reports(browser);
  await app.open('/recipes');
  const button = screen.getByRole('button', { name: 'Sign in with Google' });
  await expect(button).toBeVisible();
  // What a browser that refuses Google's window does.
  await browser.evaluate(() => { window.open = () => null; });
  await button.click();
  await expect(screen.getByRole('alert').filter({ hasText: 'Sign-in did not finish' })).toBeVisible();
  // Reloading the page is what people do next.
  await signIn(browser, TODD);
  await expect.poll(() => sent).toContain('sign-in failed auth/popup-blocked 204');
});

test('a voice adding sign-in that lands in the wrong browser is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  await app.open('/settings/voice#code=oauth2_4%2Fplanted&nonce=someone-else');
  await expect(screen.getByText('did not come from a file downloaded in this browser', { exact: false })).toBeVisible();
  await expect.poll(() => sent).toContain('keep-sync failed wrongbrowser 204');
});

test('an error nothing caught, which leaves a button doing nothing, is reported once', { tags: ['household'] }, async ({ app, browser }) => {
  const sent = await reports(browser);
  await signIn(browser, TODD);
  await app.open('/recipes');
  await expect(browser.locator('body')).toContainText(`Signed in as ${TODD}`);
  await browser.evaluate(() => {
    for (let press = 0; press < 2; press += 1) setTimeout(() => { throw new TypeError('words that stay here'); });
    void Promise.reject(new RangeError('and these'));
  });
  await expect.poll(() => sent).toContain('screen failed rangeerror 204');
  await expect.poll(() => sent.filter(report => report.startsWith('screen'))).toHaveLength(2);
  expect(sent).toContain('screen failed typeerror 204');
});
