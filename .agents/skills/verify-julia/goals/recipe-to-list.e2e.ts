// A recipe to the shopping list (map 6): a checklist at the chosen size, a pantry staple left off, only
// the ticked lines put on, each saying its recipe.
import { expect, test } from 'e2e';

import { invented, LIBRARY, TITLE } from './invented.ts';
import { signedIn } from './page.ts';

const ID = 'invented-goals-list';

test('a household member adds a recipe to the shopping list', async ({ app, agent, screen, browser }) => {
  const kept = await invented(ID);
  const { db } = kept;
  try {
    const page = await signedIn(app, browser, kept.session, `/recipes/${ID}`);
    await expect(screen.getByTestId('recipe-title')).toHaveText(TITLE);

    await agent.act('Double this recipe, then add it to the shopping list, keeping {staple} as a pantry staple so that it is left off.', { params: { staple: 'quillbax' } });
    await expect(screen.getByRole('status')).toContainText('2 items added.');
    const added = (await db.query(LIBRARY.shopping)).map(one => [one.fields.name.stringValue, one.fields.amount.stringValue, one.fields.done.booleanValue]).sort();
    expect(added).toEqual([['vrelkin', '400 g', false], ['zorbit', '4 cups', false]]);
    expect((await db.query(LIBRARY.staples)).filter(one => one.fields.name.stringValue === 'quillbax').length).toBe(1);

    await app.open('/shopping');
    await expect.poll(async () => (await page.texts('main section li > label')).filter(text => /zorbit|vrelkin|quillbax/.test(text)).sort())
      .toEqual(['vrelkin400 g', 'zorbit4 cups']);
  } finally {
    await kept.remove();
  }
});
