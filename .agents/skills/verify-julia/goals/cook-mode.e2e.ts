// Cook mode (map 5): one step at a time with what that step uses, at the size chosen, and the place kept
// on this device. Voice and the screen staying awake are not here: a browser run has no microphone.
import { expect, test } from 'e2e';

import { invented, TITLE } from './invented.ts';
import { signedIn } from './page.ts';

const ID = 'invented-goals-cook';
const USES = '[data-testid="step-ingredients"] li';

test('a household member cooks a recipe step by step', async ({ app, agent, screen, browser }) => {
  const kept = await invented(ID);
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${ID}`);
    const uses = (rows: string[]) => expect.poll(() => page.texts(USES)).toEqual(rows);
    await expect(screen.getByTestId('recipe-title')).toHaveText(TITLE);

    await agent.act('Double this recipe, then start cooking it.');
    await expect(screen.getByText('Step 1 of 2')).toBeVisible();
    await expect(screen.getByText('Warm 4 cups zorbit.')).toBeVisible();
    await uses(['4 cups zorbit']);

    await agent.act('Go to the next cooking step.');
    await expect(screen.getByText('Step 2 of 2')).toBeVisible();
    await expect(screen.getByText('Stir in 2 teaspoons quillbax and 400 g vrelkin.')).toBeVisible();
    await uses(['2 teaspoons quillbax', '400 g vrelkin']);

    await browser.reload();
    await expect(screen.getByText('Julia remembers your place: step 2 of 2.')).toBeVisible();
    await agent.act('Start cooking this recipe again.');
    await expect(screen.getByText('Step 2 of 2')).toBeVisible();
    await agent.act('Leave cooking.');
    await expect(screen.getByText('Step 2 of 2')).toHaveCount(0);
  } finally {
    await kept.remove();
  }
});
