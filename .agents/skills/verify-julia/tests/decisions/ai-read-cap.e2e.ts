import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { handleRecipeReading } from '../../../../../lib/recipe-reading/handle-request.ts';
import { SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';
import { readingSettled, storedRecipes } from '../household/household';
import { BOX, KEPT, emptyLibrary, enter, pasted, review } from './library';

const TOAST = { title: 'Test Toast', ingredients: '2 slices bread\n1 tablespoon butter', steps: 'Toast the bread.\nSpread the butter.' };
const LIMIT = 'Today’s reading limit is reached. Try again tomorrow. (HTTP 429)';
const demo = process.env.JULIA_VERIFY_DEMO === '1';

test.beforeEach(emptyLibrary);

// The dev server's stand-in reader is never counted, so the browser's request is answered
// here instead, by the app's own reading handler with a clock the test sets. No request
// leaves for the AI: each one is counted, then refused. The household counts up to a limit of 2 in the emulators.
// The demonstration library keeps no count, so there the limit is 0.
// At today’s limit nothing pasted is lost, and Keep saves it as written.
test("Julia reads at most about 200 recipes a day, then tells the person plainly that today's limit is reached and to try tomorrow.", { tags: ['household'], timeout: 300_000 }, async ({ app, browser, screen }) => {
  let asked = 0;
  let now = Date.parse('2026-12-27T07:50:00Z'); // 26 December, 23:50 Pacific.
  const ai = async (): Promise<never> => {
    asked += 1;
    throw new TypeError('no network in this test');
  };
  await browser.route(/\/api\/recipe-reading$/, async route => {
    const { response } = await handleRecipeReading(
      new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: route.request.postData, headers: route.request.headers }),
      {
        env: demo
          ? { JULIA_PREVIEW_DEMO: '1', JULIA_AI_READ_FAKE: '1', AI_READS_PER_DAY: '0' }
          : { GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '2' },
        standIn: ai,
        fetchImpl: ai,
        now: () => now,
      },
    );
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await enter(browser);
  const problem = screen.getByTestId('reading-problem');

  if (!demo) {
    for (let read = 1; read <= 2; read++) {
      await review(app, screen, SAMPLE_RECIPE);
      await expect(problem).toContainText('The AI did not answer.');
      await screen.getByRole('button', { name: 'Discard' }).click();
    }
  }
  const calls = demo ? 0 : 2;
  expect(asked).toBe(calls);

  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(pasted(TOAST));
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await readingSettled(browser);
  await expect(problem).toContainText(LIMIT);
  expect(asked).toBe(calls);
  await expect(screen.getByLabel('Title')).toHaveValue(TOAST.title);
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue(TOAST.ingredients);
  await expect(screen.getByLabel('Preparation, one step on each line')).toHaveValue(TOAST.steps);

  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  const kept = demo
    ? await browser.evaluate(() => JSON.parse(localStorage.getItem('julia.practice-library.v1')).recipes)
    : (await storedRecipes()).map(({ fields }) => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, value.stringValue])));
  expect(kept.map(({ title, ingredients, steps }) => ({ title, ingredients, steps }))).toEqual([TOAST]);

  if (!demo) {
    // Midnight Pacific time starts a new day.
    now = Date.parse('2026-12-27T08:01:00Z');
    await review(app, screen, SAMPLE_RECIPE);
    await expect(problem).toContainText('The AI did not answer.');
    expect(asked).toBe(3);
  }
});
