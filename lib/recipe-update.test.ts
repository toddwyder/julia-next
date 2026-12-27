import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, getDoc, setDoc } from 'firebase/firestore';

import { householdEmulator, TODD } from './household-emulator.ts';
import { draftOf, type Fields } from './recipe-edit.ts';
import { fromStoredRecipe } from './recipe-display.js';
import { updateRecipe } from './recipe-update.ts';

let household: Awaited<ReturnType<typeof householdEmulator>>;
before(async () => { household = await householdEmulator(); });
after(() => household?.stop());
beforeEach(() => household.clear());

// Stored as written: the display decodes one level, so the second step shows "&NewLine;".
const reading = {
  version: 1,
  ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: null, name: 'egg', notes: null, icon: null }],
  steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 1 }] }, { line: 1, uses: [] }],
};
const kept = {
  id: 'r1', title: 'Fish &amp; Egg', ingredients: '1 egg', steps: 'Boil the egg.\nType &amp;NewLine; here.', createdAt: '2026-10-27T00:00:00.000Z',
  yield: '2 servings', totalMinutes: 10, source: 'https://kitchen.example/egg', reading,
};

/** Opens the kept recipe as the edit screen does, changes the draft, and saves it. */
async function edit(change: (draft: ReturnType<typeof draftOf>) => void) {
  const db = household.as(TODD);
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), kept));
  const shown = fromStoredRecipe(kept);
  const content = shown.content as { ingredients: string; steps: string; reading?: Fields['reading'] };
  const draft = draftOf(shown.title, content);
  const opened = structuredClone(draft);
  change(draft);
  await updateRecipe(db, 'r1', opened, draft);
  return (await getDoc(doc(db, 'recipes', 'r1'))).data()!;
}

test('changing only the title leaves every other field as it was stored, and the reading still shows', async () => {
  const after = await edit(draft => { draft.title = 'Boiled Egg'; });
  assert.deepEqual(after, { ...kept, title: 'Boiled Egg' });
  assert.ok((fromStoredRecipe(after).content as { reading?: unknown }).reading);
});

test('changing one step leaves the other lines and the title as they were stored', async () => {
  const after = await edit(draft => { draft.steps[0].words = 'Boil the egg hard.'; });
  assert.equal(after.title, kept.title);
  assert.equal(after.ingredients, kept.ingredients);
  assert.equal(after.steps, 'Boil the egg hard.\nType &amp;NewLine; here.');
  assert.equal(fromStoredRecipe(after).content.steps.split('\n').length, 2);
});

test('words changed on a recipe whose stored reading does not fit them drop that reading', async () => {
  const db = household.as(TODD);
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), kept));
  const stale = { ...kept, steps: 'One step only.' };
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), stale));
  const opened = draftOf('Fish & Egg', { ingredients: '1 egg', steps: 'One step only.' });
  const changed = structuredClone(opened);
  changed.steps[0].words = 'One step, changed.';
  await updateRecipe(db, 'r1', opened, changed);
  const after = (await getDoc(doc(db, 'recipes', 'r1'))).data()!;
  assert.equal(after.steps, 'One step, changed.');
  assert.ok(!('reading' in after));
  assert.equal(after.source, kept.source);
});

test('two people who opened the same recipe each save only what they changed', async () => {
  const db = household.as(TODD);
  const flour = {
    ...kept, title: 'Bread', ingredients: '2 cups flour', steps: 'Stir in the flour.\nBake.',
    reading: { version: 1, ingredients: [{ id: 'i1', line: 0, quantity: 2, unit: 'cup', name: 'flour', notes: null, icon: null }], steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 1 }] }, { line: 1, uses: [] }] },
  };
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), flour));
  const open = () => { const shown = fromStoredRecipe(flour); return draftOf(shown.title, shown.content as { ingredients: string; steps: string; reading?: Fields['reading'] }); };
  const stored = async () => (await getDoc(doc(db, 'recipes', 'r1'))).data()!;

  const [first, second] = [open(), open()];
  await updateRecipe(db, 'r1', open(), { ...first, edits: { i1: { quantity: '3' } } });
  second.steps[1].words = 'Bake until golden.';
  await updateRecipe(db, 'r1', open(), second);
  let after = await stored();
  assert.equal(after.ingredients, '3 cups flour');
  assert.equal(after.reading.ingredients[0].quantity, 3);
  assert.equal(after.steps, 'Stir in the flour.\nBake until golden.');

  // The same field changed by both: the last Save wins.
  const third = open();
  await updateRecipe(db, 'r1', open(), { ...third, edits: { i1: { quantity: '4' } } });
  after = await stored();
  assert.equal(after.ingredients, '4 cups flour');
  assert.equal(after.steps, 'Stir in the flour.\nBake until golden.');
});
