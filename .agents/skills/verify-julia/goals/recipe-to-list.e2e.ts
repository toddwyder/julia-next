// A recipe to the shopping list (map 6): a checklist at the chosen size, a pantry staple left off, only
// the ticked lines put on, each saying its recipe.
import { expect, test } from 'e2e';

import { cookingCopy, LIBRARY } from './copy.ts';
import { signedIn } from './page.ts';
import { same } from './reads.ts';

test('a household member adds a recipe to the shopping list', async ({ app, agent, browser }) => {
  const kept = await cookingCopy();
  const { db } = kept;
  const { staple, added: items } = kept.expected;
  try {
    const { page, texts } = await signedIn(app, browser, kept.session, `/recipes/${kept.id}`);
    await same(() => texts('[data-testid="recipe-title"]'), [kept.title], "the page's title is not the copy's");
    const added = () => expect(browser.locator('[role=status]').filter({ hasText: /items added\./ }));
    // Each stored item with its amount, whether it is done, and the recipe it says it came from.
    const stored = async () => (await db.query(LIBRARY.shopping))
      .map(({ fields }) => [fields.name?.stringValue, fields.amount?.stringValue, fields.done?.booleanValue, fields.recipeId?.stringValue, fields.recipe?.stringValue])
      .sort();
    const wanted = (rows: typeof items) => rows.map(([name, amount]) => [name, amount, false, kept.id, kept.title]).sort();

    await agent.act('Double this recipe, then add it to the shopping list, keeping {staple} as a pantry staple so that it is left off.', { params: { staple } });
    await added().toContainText(`${items.length} items added.`);
    // The screen says so before the server has them, so the server is asked until it does.
    await same(stored, wanted(items), 'the items stored are not what the copy puts on, each with its recipe');
    await expect.poll(async () => (await db.query(LIBRARY.staples)).filter(one => one.fields.name?.stringValue === staple).length).toBe(1);

    await app.open('/shopping');
    // Each row of the list, and what it says under "From 1 recipe".
    const rows = () => page.locator('main section li:has(> label)').evaluateAll(found => found.map(row => [
      row.querySelector(':scope > label')!.textContent!.replace(/\s+/g, ' ').trim(),
      [...row.querySelectorAll('ul li')].map(from => from.textContent!),
    ]).sort());
    const shut = page.locator('main section li button[aria-expanded="false"]');
    await expect.poll(() => shut.count()).toBe(items.length);
    while (await shut.count()) await shut.first().click();
    await same(rows, items.map(([name, amount]) => [name + amount, [`${kept.title}: ${amount}`]]).sort(), 'the list does not show each item with its recipe');

    // Once more by hand, with one ordinary item unticked: it is not added again.
    await app.open(`/recipes/${kept.id}`);
    await page.locator('button', { hasText: /^Double$/ }).click();
    await page.locator('button', { hasText: 'Add to shopping list' }).click();
    const boxes = page.locator('dialog[open] input[type="checkbox"]');
    const confirm = page.locator('dialog[open] button', { hasText: /^Add \d+ items?$/ });
    await expect.poll(() => confirm.isEnabled()).toBe(true);
    // The whole checklist, in the recipe's order: every line ticked but the pantry staple, whose doubled
    // amount is on the copy's doubled recipe.
    const at = kept.expected.double.findIndex(line => line.endsWith(` ${staple}`));
    const amount = kept.expected.double[at]?.slice(0, -` ${staple}`.length);
    const offered = items.map(([name, amount]) => [`${name}, ${amount}`, true]).toSpliced(at, 0, [`${staple}, ${amount}`, false]);
    const checklist = () => boxes.evaluateAll(found => found.map(box => [box.getAttribute('aria-label'), (box as HTMLInputElement).checked]));
    await same(checklist, offered, "the checklist's lines, amounts or ticks are not the copy's");
    await boxes.first().click();
    await same(checklist, offered.map(([label, ticked], line) => [label, line === 0 ? false : ticked]), 'the click did not untick its line alone');
    await confirm.click();
    await added().toContainText(`${items.length - 1} items added.`);
    await same(stored, wanted([...items, ...items.slice(1)]), 'the unticked item was added, or a ticked one was not');
  } finally {
    await kept.remove();
  }
});
