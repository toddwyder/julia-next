// Cook mode (map 5): every step in turn with what that step uses, at the size chosen, the place kept on
// this device and the stored recipe left as it was. Voice and the screen staying awake are not here: a
// browser run has no microphone.
import { isDeepStrictEqual } from 'node:util';

import { expect, test } from 'e2e';

import { cookingCopy, LIBRARY } from './copy.ts';
import { signedIn } from './page.ts';
import { same } from './reads.ts';

const USES = '[data-testid="step-ingredients"] li';
const TEXT = 'section[aria-current="step"] > p';

test('a household member cooks a recipe step by step', async ({ app, agent, screen, browser }) => {
  const kept = await cookingCopy();
  try {
    const { page, texts } = await signedIn(app, browser, kept.session, `/recipes/${kept.id}`);
    const steps = kept.expected.cook;
    /** The screen is on step `n`, with that step's words and what it uses. */
    const onStep = async (n: number) => {
      await expect(screen.getByText(`Step ${n} of ${steps.length}`)).toBeVisible();
      await same(() => texts(TEXT), [steps[n - 1].text], `step ${n} does not say what the copy's step says`);
      await same(() => texts(USES), steps[n - 1].uses, `step ${n} does not list what the copy's step uses`);
    };
    const press = (name: 'Next' | 'Previous') => page.locator('[aria-label="Cook mode"] button', { hasText: name }).click();
    await same(() => texts('[data-testid="recipe-title"]'), [kept.title], "the page's title is not the copy's");
    const stored = () => kept.db.get(`${LIBRARY.recipes}/${kept.id}`);
    const before = await stored();

    await agent.act('Double this recipe, then start cooking it.');
    await onStep(1);

    await agent.act('Go to the next cooking step.');
    await onStep(2);

    // On to the last step and back, so that the place kept is step 2 again.
    for (let n = 3; n <= steps.length; n += 1) {
      await press('Next');
      await onStep(n);
    }
    for (let n = steps.length - 1; n >= 2; n -= 1) {
      await press('Previous');
      await onStep(n);
    }

    await browser.reload();
    await expect(screen.getByText(`Julia remembers your place: step 2 of ${steps.length}.`)).toBeVisible();
    await agent.act('Start cooking this recipe again.');
    await expect(screen.getByText(`Step 2 of ${steps.length}`)).toBeVisible();
    await agent.act('Leave cooking.');
    await expect(screen.getByText(`Step 2 of ${steps.length}`)).toHaveCount(0);
    expect(isDeepStrictEqual(await stored(), before), 'cooking changed the stored recipe').toBe(true);
  } finally {
    await kept.remove();
  }
});
