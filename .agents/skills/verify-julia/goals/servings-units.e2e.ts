// A recipe shown at another size and in other units (map 4). The screen shows the amounts worked out by
// hand, the stored recipe is never written, and after a reload the size is the recipe's own again while
// the units chosen on this device stay.
import { expect, test } from 'e2e';

import { invented, LIBRARY, TITLE } from './invented.ts';
import { signedIn } from './page.ts';

const ID = 'invented-goals-servings';
const ROWS = '[data-testid="recipe-ingredients"] li';

test('a household member changes servings and units of a recipe', async ({ app, agent, screen, browser }) => {
  const kept = await invented(ID);
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${ID}`);
    const shows = (rows: string[]) => expect.poll(() => page.texts(ROWS)).toEqual(rows);
    await expect(screen.getByTestId('recipe-title')).toHaveText(TITLE);
    await shows(['2 cups zorbit', '1 teaspoon quillbax', '200 g vrelkin']);

    await agent.act('Show this recipe at double its size.');
    await expect(screen.getByText('Servings: 8')).toBeVisible();
    await shows(['4 cups zorbit', '2 teaspoons quillbax', '400 g vrelkin']);

    await agent.act('Show the amounts of this recipe in metric units.');
    await expect(browser.locator('[aria-label="Units"] button[aria-pressed="true"]')).toHaveText('Metric');
    await shows(['946 ml zorbit', '10 ml quillbax', '400 g vrelkin']);

    await browser.reload();
    await expect(screen.getByText('Servings: 4')).toBeVisible();
    await shows(['473 ml zorbit', '5 ml quillbax', '200 g vrelkin']);

    await agent.act('Show the amounts of this recipe in imperial units.');
    await expect(browser.locator('[aria-label="Units"] button[aria-pressed="true"]')).toHaveText('Imperial');
    await shows(['2 cups zorbit', '1 teaspoon quillbax', '7 oz vrelkin']);
    expect((await kept.db.get(`${LIBRARY.recipes}/${ID}`)).updateTime).toBe(kept.written);
  } finally {
    await kept.remove();
  }
});
