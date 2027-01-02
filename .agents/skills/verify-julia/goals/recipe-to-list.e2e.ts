// A recipe to the shopping list (map 6): a checklist at the chosen size, a pantry staple left off, only
// the ticked lines put on, each saying its recipe.
import { expect, test } from 'e2e';

import { cookingCopy, LIBRARY } from './copy.ts';
import { signedIn } from './page.ts';


test('a household member adds a recipe to the shopping list', async ({ app, agent, screen, browser }) => {
  const kept = await cookingCopy();
  const { db } = kept;
  const { staple, added: items } = kept.expected;
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${kept.id}`);
    await expect(screen.getByTestId('recipe-title')).toHaveText(kept.title);

    await agent.act('Double this recipe, then add it to the shopping list, keeping {staple} as a pantry staple so that it is left off.', { params: { staple } });
    await expect(browser.locator('[role=status]').filter({ hasText: `${items.length} items added.` })).toBeVisible();
    // The screen says so before the server has them, so the server is asked until it does.
    const added = async () => (await db.query(LIBRARY.shopping)).map(one => [one.fields.name.stringValue, one.fields.amount.stringValue, one.fields.done.booleanValue]).sort();
    await expect.poll(added).toEqual(items.map(([name, amount]) => [name, amount, false]).sort());
    await expect.poll(async () => (await db.query(LIBRARY.staples)).filter(one => one.fields.name?.stringValue === staple).length).toBe(1);

    await app.open('/shopping');
    const lines = items.map(([name, amount]) => name + amount).sort();
    await expect.poll(async () => (await page.texts('main section li > label')).filter(text => text.startsWith(staple) || items.some(([name]) => text.startsWith(name))).sort())
      .toEqual(lines);
  } finally {
    await kept.remove();
  }
});
