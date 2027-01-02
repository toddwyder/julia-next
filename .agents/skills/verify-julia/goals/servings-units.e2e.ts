// A recipe shown at another size and in other units (map 4). The screen shows the amounts worked out by
// hand, the stored recipe is never written, and after a reload the size is the recipe's own again while
// the units chosen on this device stay.
import { expect, test } from 'e2e';

import { cookingCopy, LIBRARY } from './copy.ts';
import { signedIn } from './page.ts';
import { same } from './reads.ts';

const ROWS = '[data-testid="recipe-ingredients"] li';

test('a household member changes servings and units of a recipe', async ({ app, agent, screen, browser }) => {
  const kept = await cookingCopy();
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${kept.id}`);
    const shows = (rows: string[], when: string) => same(() => page.texts(ROWS), rows, `the ingredient rows ${when} are not the copy's`);
    await same(() => page.texts('[data-testid="recipe-title"]'), [kept.title], "the page's title is not the copy's");
    await shows(kept.expected.written, 'as written');

    await agent.act('Show this recipe at double its size.');
    await expect(screen.getByText('Servings: 8')).toBeVisible();
    await shows(kept.expected.double, 'at double');

    await agent.act('Show the amounts of this recipe in metric units.');
    await expect(browser.locator('[aria-label="Units"] button[aria-pressed="true"]')).toHaveText('Metric');
    await shows(kept.expected.doubleMetric, 'at double in metric');

    await browser.reload();
    await expect(screen.getByText('Servings: 4')).toBeVisible();
    await shows(kept.expected.metric, 'in metric after a reload');

    await agent.act('Show the amounts of this recipe in imperial units.');
    await expect(browser.locator('[aria-label="Units"] button[aria-pressed="true"]')).toHaveText('Imperial');
    await shows(kept.expected.written, 'back in imperial');
    expect((await kept.db.get(`${LIBRARY.recipes}/${kept.id}`)).updateTime).toBe(kept.written);
  } finally {
    await kept.remove();
  }
});
