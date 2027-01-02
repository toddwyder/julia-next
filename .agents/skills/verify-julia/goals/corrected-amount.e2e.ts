// A corrected amount and note are what Julia uses (JUL-549): one real saved recipe (goals/real.ts) with
// a line that says its amount twice, "1 cup/200g" and then more words, corrected on the edit screen,
// and the same recipe corrected on the review screen. No word of the recipe is written here: the line
// is found as the run starts, and only the figures typed are made up.
//
// No `agent.act`: every click is written out, so that no AI sees the recipe. The browser answers the
// reading with the copy's own.
import { isDeepStrictEqual } from 'node:util';

import { expect, test } from 'e2e';

import { libraryFor } from '../../../../lib/test-household.ts';
import { testHousehold } from '../../../../scripts/smoke-household.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { signedIn } from './page.ts';
import { database, same } from './reads.ts';
import { real } from './real.ts';
import { CONFIG, DOCUMENTS, MEMBER } from './site.ts';

const member = testSession(CONFIG);
const LIBRARY = libraryFor(MEMBER);
const EVERY = [LIBRARY.recipes, LIBRARY.shopping, LIBRARY.staples, LIBRARY.aisles, LIBRARY.aisleOrder];
const { keepRecipe, empty } = testHousehold(member.call, CONFIG.projectId);

const plain = (value: any): any => 'mapValue' in value ? Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, one]) => [key, plain(one)]))
  : 'arrayValue' in value ? (value.arrayValue.values ?? []).map(plain) : 'integerValue' in value ? Number(value.integerValue)
    : 'nullValue' in value ? null : Object.values(value)[0];
const recipeOf = (fields: Record<string, any>) => plain({ mapValue: { fields } });

test('a household member corrects an amount and its note on both screens, and Julia uses the new figures', async ({ app, browser }) => {
  const copy = real('two-measures-named-in-its-step');
  const saved = recipeOf(copy.document.fields);
  const lines: string[] = saved.ingredients.split('\n');
  // The line with "200g" and more words in its note, and a line beside it that has a note of its own.
  const row = saved.reading.ingredients.find((one: any) => one.unit === 'cup' && /^\d+g, \D+$/.test(one.notes ?? ''));
  const other = saved.reading.ingredients.find((one: any) => one !== row && /^\d+g$/.test(one.notes ?? ''));
  expect(Boolean(row && other), 'the copy has no two such lines').toBe(true);
  const { name } = row;
  const words = row.notes.slice(row.notes.indexOf(', ') + 2);
  // What is typed is 3 cups and 600g. What each screen must say of that, worked out by hand.
  const NOTE = `600g, ${words}`;
  const LINE = `3 cups ${name}, ${NOTE}`;
  const VIEWS = [
    { units: 'As written', amount: '3 cups', row: LINE },
    { units: 'Metric', amount: '600 g', row: `600 g ${name}, ${words}` },
    { units: 'Imperial', amount: '3 cups', row: `3 cups ${name}, ${words}` },
  ];

  const session = await member.signIn(await member.password(false));
  const token = session.idToken;
  const db = database(member.call, DOCUMENTS, token);
  const everything = async () => (await Promise.all(EVERY.map(collection => db.query(collection)))).flat();
  await empty(token);
  const before = await everything();

  try {
    await keepRecipe(token, copy.document);
    const { page, texts } = await signedIn(app, browser, session, `/recipes/${copy.id}`);
    const press = (group: string, button: string) => page.getByRole('group', { name: group }).getByRole('button', { name: button, exact: true }).click();
    const offered = () => page.locator(`dialog[open] input[type="checkbox"][aria-label^="${name}, "]`).evaluateAll(found => found.map(box => box.getAttribute('aria-label')));
    const addToList = async () => {
      await page.locator('button', { hasText: 'Add to shopping list' }).click();
      const confirm = page.locator('dialog[open] button', { hasText: /^Add \d+ items?$/ });
      await expect.poll(() => confirm.isEnabled()).toBe(true);
      await confirm.click();
      await expect.poll(() => page.locator('[role=status]').filter({ hasText: /items added\./ }).count()).toBeGreaterThan(0);
    };
    /** Every stored list item of the corrected ingredient, as its id and amount. */
    const listed = async () => (await db.query(LIBRARY.shopping)).filter(one => one.fields.name?.stringValue === name)
      .map(one => [one.name.split('/').at(-1), one.fields.amount?.stringValue, one.updateTime]);

    /** The changed line as it is stored, and every other line and note as it was. */
    const stored = async (id: string) => {
      const now = async () => recipeOf((await db.get(`${LIBRARY.recipes}/${id}`)).fields);
      const wanted = [lines.with(row.line, LINE).join('\n'), saved.reading.ingredients.map((one: any) => (one.id === row.id ? NOTE : one.notes))];
      await same(async () => { const recipe = await now(); return [recipe.ingredients, recipe.reading.ingredients.map((one: any) => one.notes)]; },
        wanted, 'the stored lines and notes are not what the boxes said, with every other one as it was');
    };

    /** Types 3 cups and 600g into the line's boxes, which must both be there to be seen. */
    const correct = async () => {
      const boxes = page.getByRole('group', { name: lines[row.line], exact: true });
      const note = boxes.getByLabel('Note', { exact: true });
      await expect.poll(() => note.count(), { message: 'there is no Note box' }).toBe(1);
      await same(() => note.inputValue(), row.notes, 'the Note box does not hold the note');
      await same(() => page.getByRole('group', { name: lines[other.line], exact: true }).getByLabel('Note', { exact: true }).inputValue(), other.notes, 'the other line has no Note box');
      await boxes.getByLabel('Amount', { exact: true }).fill('3');
      await note.fill(NOTE);
    };

    /** The recipe page, cook mode, the checklist and a new list item of the recipe whose page is open. */
    const seesCorrected = async () => {
      for (const view of VIEWS) {
        await press('Units', view.units);
        await same(async () => (await texts('[data-testid="recipe-ingredients"] li')).filter(text => text.includes(name)), [view.row], `the recipe page in ${view.units} does not say the new figures`);
        await page.locator('button', { hasText: /^Start cooking$/ }).click();
        const step = 'section[aria-current="step"]';
        await same(async () => (await texts(`${step} [data-testid="step-ingredients"] li`)).filter(text => text.includes(name)), [view.row], `cook mode's list in ${view.units} does not say the new figures`);
        await same(async () => (await texts(`${step} p`))[0].includes(`${view.amount} ${name}`), true, `cook mode's step in ${view.units} does not say the new amount`);
        await page.locator('button', { hasText: 'Exit cooking' }).click();
        await page.locator('button', { hasText: 'Add to shopping list' }).click();
        await same(offered, [`${name}, ${view.amount}`], `the checklist in ${view.units} does not offer the new amount`);
        await page.locator('dialog[open] button', { hasText: /^Cancel$/ }).click();
      }
      const had = await listed();
      await press('Units', 'Metric');
      await addToList();
      await same(async () => (await listed()).filter(([id]) => !had.some(one => one[0] === id)).map(([, amount]) => amount), ['600 g'], 'the item newly added does not have the new amount');
      await same(async () => (await listed()).filter(([id]) => had.some(one => one[0] === id)), had, 'an item already on the list changed');
    };

    // On the list before the correction, as the recipe had it.
    await press('Units', 'As written');
    await addToList();
    await expect.poll(async () => (await listed()).length).toBe(1);
    const old = await listed();

    await page.locator('a', { hasText: /^Edit$/ }).click();
    await correct();
    await page.locator('button', { hasText: /^Save$/ }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/recipes/${copy.id}`);
    await stored(copy.id);
    await same(listed, old, 'saving the correction changed the item already on the list');
    await seesCorrected();

    // The same correction on the review screen, starting with an empty library so that it is not a copy.
    await empty(token);
    await browser.route({ method: 'POST', url: '**/api/recipe-reading' }, async route => { await route.fulfill({ json: { reading: saved.reading } }); });
    await app.open('/recipes/import');
    await page.getByLabel('Paste a link, or the recipe’s text').fill(`${copy.title}\nIngredients\n${saved.ingredients}\nMethod\n${saved.steps}`);
    await page.locator('button', { hasText: /^Read recipe$/ }).click();
    await expect.poll(() => page.locator('[data-testid="reading"]').count()).toBe(1);
    await correct();
    await page.locator('button', { hasText: /^Keep$/ }).click();
    await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/recipes\/(?!new$|import$)[^/]+$/);
    const id = new URL(page.url()).pathname.split('/').at(-1)!;
    await stored(id);
    await seesCorrected();
  } finally {
    await testSite.cleaningUp(async () => {
      await empty(token);
      console.log(`READS this test made: ${db.reads()}`);
      expect(isDeepStrictEqual(await everything(), before), 'the test household is not as it was').toBe(true);
    });
  }
});
