// Cook mode (map 5): one step at a time with what that step uses, at the size chosen, and the place kept
// on this device. Voice and the screen staying awake are not here: a browser run has no microphone.
import { expect, test } from 'e2e';

import { cookingCopy } from './copy.ts';
import { signedIn } from './page.ts';

const USES = '[data-testid="step-ingredients"] li';

test('a household member cooks a recipe step by step', async ({ app, agent, screen, browser }) => {
  const kept = await cookingCopy();
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${kept.id}`);
    const uses = (rows: string[]) => expect.poll(() => page.texts(USES)).toEqual(rows);
    await expect(screen.getByTestId('recipe-title')).toHaveText(kept.title);

    await agent.act('Double this recipe, then start cooking it.');
    const [first, second] = kept.expected.cook;
    await expect(screen.getByText('Step 1 of 5')).toBeVisible();
    await expect(screen.getByText(first.text)).toBeVisible();
    await uses(first.uses);

    await agent.act('Go to the next cooking step.');
    await expect(screen.getByText('Step 2 of 5')).toBeVisible();
    await expect(screen.getByText(second.text)).toBeVisible();
    await uses(second.uses);

    await browser.reload();
    await expect(screen.getByText('Julia remembers your place: step 2 of 5.')).toBeVisible();
    await agent.act('Start cooking this recipe again.');
    await expect(screen.getByText('Step 2 of 5')).toBeVisible();
    await agent.act('Leave cooking.');
    await expect(screen.getByText('Step 2 of 5')).toHaveCount(0);
  } finally {
    await kept.remove();
  }
});
