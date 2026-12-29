import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { keep, review } from '../decisions/library';
import { TODD, recordRecipeEvents, resetHousehold, signIn } from './household';

test.beforeEach(resetHousehold);

// Automation has no microphone to speak into, so the browser's speech recognition is replaced
// with one the test speaks and fails through. A real Chrome drive is the card's proof.
const fakeRecognition = browser => browser.evaluate(() => {
  const made: any[] = [];
  class Recognition {
    listening = false;
    onresult: any;
    onerror: any;
    onend: any;
    constructor() { made.push(this); }
    start() { this.listening = true; }
    abort() { this.listening = false; setTimeout(() => { this.onerror({ error: 'aborted' }); this.onend(); }); }
  }
  // Only a session that is listening can hear or fail.
  const last = () => {
    const one = made[made.length - 1];
    if (!one?.listening) throw new Error('nothing is listening');
    return one;
  };
  // Like the real one, a session hears one thing or fails, then ends.
  const end = (one: any) => { one.listening = false; one.onend(); };
  Object.assign(window, {
    SpeechRecognition: Recognition,
    webkitSpeechRecognition: Recognition,
    microphones: () => made.map(one => one.listening),
    say: (transcript: string) => { const one = last(); one.onresult({ results: [[{ transcript }]] }); end(one); },
    // A fatal error makes the page abort the session, which is then already ending.
    fail: (error: string) => { const one = last(); one.onerror({ error }); if (one.listening) end(one); },
  });
});
const say = (browser, words: string) => browser.evaluate(words => (window as any).say(words), words);
const fail = (browser, error: string) => browser.evaluate(error => (window as any).fail(error), error);
const listening = browser => browser.evaluate(() => (window as any).microphones().filter(Boolean).length);

// A test browser cannot switch apps, so the page is told it was hidden and then seen again.
const see = (browser, state) => browser.evaluate(state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

async function keptRecipe(app, browser, screen) {
  await signIn(browser, TODD);
  await review(app, screen, SAMPLE_RECIPE);
  await keep(browser, screen);
  await expect(screen.getByRole('button', { name: 'Start cooking' })).toBeVisible();
}

const voice = browser => browser.locator('[aria-label="Cook mode"] button[aria-pressed]');
const said = browser => browser.locator('[aria-label="Cook mode"] [role="status"]');
const step = (browser, number: number) => browser.locator(`section[aria-label="Step ${number}"]`);

test('saying next and back moves the step, anything else is shown and moves nothing', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  expect(await listening(browser)).toBe(0);

  await voice(browser).click();
  await expect(said(browser)).toContainText('Listening');
  expect(await listening(browser)).toBe(1);

  for (const [words, number] of [['Next.', 2], ['back', 1], ['next step', 2], ['Go back', 1], ['next', 2], ['previous', 1]] as const) {
    await say(browser, words);
    await expect(step(browser, number)).toBeVisible();
    // Each thing heard ends its session, so another is started.
    await expect.poll(() => listening(browser)).toBe(1);
  }

  await say(browser, 'what comes after the onions');
  await expect(said(browser)).toContainText('Julia heard “what comes after the onions”');
  await expect(step(browser, 1)).toBeVisible();

  // Silence is not a failure.
  await expect.poll(() => listening(browser)).toBe(1);
  await fail(browser, 'no-speech');
  await expect.poll(() => listening(browser)).toBe(1);

  // A hidden page does not listen, and listens again once seen, with one microphone.
  await see(browser, 'hidden');
  await expect.poll(() => listening(browser)).toBe(0);
  await see(browser, 'visible');
  await expect.poll(() => listening(browser)).toBe(1);
  await new Promise(resolve => setTimeout(resolve, 1000));
  expect(await listening(browser)).toBe(1);

  await voice(browser).click();
  expect(await listening(browser)).toBe(0);
  await expect(said(browser)).toHaveText('');
  expect(reported.filter((event: any) => event.action === 'voice')).toEqual([]);
});

test('it stops listening when the person leaves cook mode', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await voice(browser).click();
  await screen.getByRole('button', { name: 'Exit cooking' }).click();
  await expect.poll(() => listening(browser)).toBe(0);

  // Leaving for another page lets go too, and coming back does not listen by itself.
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await voice(browser).click();
  await screen.getByRole('link', { name: '← Library' }).click();
  await expect.poll(() => listening(browser)).toBe(0);
  await browser.evaluate(() => history.back());
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'false');
  expect(await listening(browser)).toBe(0);
});

test('a refused microphone and a recognition error are said plainly and reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const answered: number[] = [];
  await browser.route(/\/api\/recipe-events$/, async route => {
    const response = await route.fetch();
    if (JSON.parse(route.request.postData ?? '{}').action === 'voice') answered.push(response.status);
    await route.fulfill({ status: response.status, headers: response.headers, body: await response.body() });
  });
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);
  await screen.getByRole('button', { name: 'Start cooking' }).click();

  await voice(browser).click();
  await fail(browser, 'not-allowed');
  await expect(said(browser)).toContainText('Julia may not use the microphone');
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'false');
  await voice(browser).click();
  await fail(browser, 'network');
  await expect(said(browser)).toContainText('Voice control stopped');
  expect(await listening(browser)).toBe(0);

  await expect.poll(() => reported.filter((event: any) => event.action === 'voice')).toEqual([
    { action: 'voice', outcome: 'failed', code: 'not-allowed' },
    { action: 'voice', outcome: 'failed', code: 'network' },
  ]);
  await expect.poll(() => answered).toEqual([204, 204]);
  await screen.getByRole('button', { name: 'Next' }).click();
  await expect(step(browser, 2)).toBeVisible();
});

test('a microphone that keeps being cut off is given up on, and silence is not', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await voice(browser).click();
  const ends = async (error: string, times: number) => {
    for (let i = 0; i < times; i++) {
      await expect.poll(() => listening(browser)).toBe(1);
      await fail(browser, error);
    }
  };

  // Silence, and the page being hidden, never count, however often.
  await ends('no-speech', 7);
  for (let i = 0; i < 6; i++) {
    await see(browser, 'hidden');
    await see(browser, 'visible');
    await expect.poll(() => listening(browser)).toBe(1);
  }
  // Silence or speech starts the count again.
  await ends('aborted', 4);
  await ends('no-speech', 1);
  await ends('aborted', 4);
  await expect.poll(() => listening(browser)).toBe(1);
  await say(browser, 'next');
  await ends('aborted', 4);
  await expect.poll(() => listening(browser)).toBe(1);
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'true');
  expect(reported.filter((event: any) => event.action === 'voice')).toEqual([]);

  await ends('aborted', 1);
  await expect(said(browser)).toHaveText('Voice stopped listening. Tap Voice to try again.');
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'false');
  await new Promise(resolve => setTimeout(resolve, 1000));
  expect(await listening(browser)).toBe(0);
  await expect.poll(() => reported.filter((event: any) => event.action === 'voice')).toEqual([{ action: 'voice', outcome: 'failed', code: 'aborted-repeatedly' }]);

  // Tapping again starts with a clean count.
  await voice(browser).click();
  await ends('aborted', 4);
  await expect.poll(() => listening(browser)).toBe(1);
});

test('a browser with no speech recognition says so and the buttons work', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await browser.evaluate(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }); });
  await screen.getByRole('button', { name: 'Start cooking' }).click();
  await expect(said(browser)).toContainText('This browser cannot hear voice commands');
  await expect(voice(browser)).toHaveCount(0);
  await screen.getByRole('button', { name: 'Next' }).click();
  await expect(step(browser, 2)).toBeVisible();
  expect(reported.filter((event: any) => event.action === 'voice')).toEqual([]);
});

const startListening = (screen) => screen.getByRole('button', { name: 'Start cooking and listen' });

test('one tap beside Start cooking opens step 1 already listening', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);

  await startListening(screen).click();
  await expect(step(browser, 1)).toBeVisible();
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'true');
  await expect(said(browser)).toContainText('Listening');
  expect(await listening(browser)).toBe(1);

  await say(browser, 'next step');
  await expect(step(browser, 2)).toBeVisible();
  await expect.poll(() => listening(browser)).toBe(1);
  await say(browser, 'go back');
  await expect(step(browser, 1)).toBeVisible();

  await screen.getByRole('button', { name: 'Exit cooking' }).click();
  await expect.poll(() => listening(browser)).toBe(0);

  // Start cooking by itself still listens to nothing.
  await screen.getByRole('button', { name: 'Start cooking', exact: true }).click();
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'false');
  await expect(voice(browser)).toHaveText('Voice');
  expect(await listening(browser)).toBe(0);
  await screen.getByRole('button', { name: 'Exit cooking' }).click();

  // Leaving the page lets go, and coming back does not listen without another tap.
  await startListening(screen).click();
  await screen.getByRole('link', { name: '← Library' }).click();
  await expect.poll(() => listening(browser)).toBe(0);
  await browser.evaluate(() => history.back());
  await expect(voice(browser)).toHaveAttribute('aria-pressed', 'false');
  await new Promise(resolve => setTimeout(resolve, 1000));
  expect(await listening(browser)).toBe(0);
  expect(reported.filter((event: any) => event.action === 'voice')).toEqual([]);
});

test('the microphone beside Start cooking still opens cook mode when refused', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await fakeRecognition(browser);
  await startListening(screen).click();
  await fail(browser, 'not-allowed');
  await expect(step(browser, 1)).toBeVisible();
  await expect(said(browser)).toContainText('Julia may not use the microphone');
  await expect.poll(() => reported.filter((event: any) => event.action === 'voice')).toEqual([{ action: 'voice', outcome: 'failed', code: 'not-allowed' }]);
});

test('the microphone beside Start cooking says why in a browser that cannot hear', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reported = await recordRecipeEvents(browser);
  await keptRecipe(app, browser, screen);
  await browser.evaluate(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }); });
  await startListening(screen).click();
  await expect(step(browser, 1)).toBeVisible();
  await expect(said(browser)).toContainText('This browser cannot hear voice commands');
  await expect.poll(() => reported.filter((event: any) => event.action === 'voice')).toEqual([{ action: 'voice', outcome: 'failed', code: 'unsupported' }]);
});
