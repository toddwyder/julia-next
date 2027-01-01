import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, getDoc, setDoc } from 'firebase/firestore';

import { householdEmulator, TODD } from './household-emulator.ts';
import { draftOf, type Fields } from './recipe-edit.ts';
import { fromStoredRecipe } from './recipe-display.js';
import { updatePracticeRecipe, updateRecipe } from './recipe-update.ts';
import { PRACTICE_KEY } from './practice-library.js';
import { TEST_EMAIL } from './test-household.ts';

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

/** What another member saves between this person opening the recipe and pressing Save. */
async function editAfter(stored: Record<string, unknown>, others: Record<string, unknown>, change: (draft: ReturnType<typeof draftOf>) => void) {
  const db = household.as(TODD);
  const shown = fromStoredRecipe(stored);
  const draft = draftOf(shown.title, shown.content as Parameters<typeof draftOf>[1]);
  const opened = structuredClone(draft);
  change(draft);
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), { ...stored, ...others }));
  await updateRecipe(db, 'r1', opened, draft);
  return (await getDoc(doc(db, 'recipes', 'r1'))).data()!;
}

const guessed = { ...kept, yield: 'about 4 servings' };

test('a guessed number of servings stays as it was when only the title or an ingredient changes', async () => {
  const titled = await editAfter(guessed, {}, draft => { draft.title = 'Boiled Egg'; });
  assert.equal(titled.yield, 'about 4 servings');
  const changed = await editAfter(guessed, {}, draft => { draft.edits = { i1: { quantity: '2' } }; });
  assert.equal(changed.yield, 'about 4 servings');
  assert.match(changed.ingredients, /^2 /);
});

test('another member\'s new servings stay when this person did not change theirs', async () => {
  const titled = await editAfter(guessed, { yield: '8 servings' }, draft => { draft.title = 'Boiled Egg'; });
  assert.deepEqual([titled.title, titled.yield], ['Boiled Egg', '8 servings']);
  const changed = await editAfter(guessed, { yield: 'about 6 bars' }, draft => { draft.edits = { i1: { quantity: '2' } }; });
  assert.equal(changed.yield, 'about 6 bars');
});

test('an entered number of servings is saved without "about", and nothing else changes', async () => {
  assert.deepEqual(await editAfter(guessed, {}, draft => { draft.servings = '6'; }), { ...kept, yield: '6 servings' });
  assert.equal((await editAfter(guessed, { yield: 'about 6 bars' }, draft => { draft.servings = '6'; })).yield, '6 bars');
});

test('servings are added to a recipe that had none, and an emptied box removes them', async () => {
  const { yield: _, ...bare } = kept;
  assert.equal((await editAfter(bare, {}, draft => { draft.servings = '4'; })).yield, '4');
  assert.deepEqual(await editAfter(guessed, {}, draft => { draft.servings = ''; }), bare);
});

const TEST_ACCOUNT = { uid: 'smoke', email: TEST_EMAIL };

test('the test household saves its edit to its own recipes', async () => {
  await household.admin(admin => setDoc(doc(admin, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
  await household.admin(admin => setDoc(doc(admin, 'testRecipes', 'r1'), guessed));
  const db = household.as(TEST_ACCOUNT);
  const shown = fromStoredRecipe(guessed);
  const draft = draftOf(shown.title, shown.content as Parameters<typeof draftOf>[1]);
  await updateRecipe(db, 'r1', draft, { ...draft, servings: '6' }, 'testRecipes');
  assert.equal((await getDoc(doc(db, 'testRecipes', 'r1'))).data()!.yield, '6 servings');
});

test('an edit that leaves the time box alone keeps the time, also one another person changed meanwhile', async () => {
  const db = household.as(TODD);
  assert.equal((await edit(draft => { draft.title = 'Boiled Egg'; })).totalMinutes, 10);
  const opened = draftOf('Fish & Egg', { ingredients: '1 egg', steps: 'Boil the egg.', totalMinutes: 10 });
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), { ...kept, totalMinutes: 25 }));
  await updateRecipe(db, 'r1', opened, { ...structuredClone(opened), title: 'Theirs stays' });
  assert.equal((await getDoc(doc(db, 'recipes', 'r1'))).data()!.totalMinutes, 25);
});

test('a time typed over one another person changed meanwhile wins, and an emptied box takes the time away', async () => {
  const db = household.as(TODD);
  const opened = draftOf('Fish & Egg', { ingredients: '1 egg', steps: 'Boil the egg.', totalMinutes: 10 });
  const stored = async () => (await getDoc(doc(db, 'recipes', 'r1'))).data()!;
  for (const [time, minutes] of [['1 h 30', 90], ['', undefined]] as const) {
    await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), { ...kept, totalMinutes: 25 }));
    await updateRecipe(db, 'r1', opened, { ...structuredClone(opened), time });
    const after = await stored();
    assert.equal(after.totalMinutes, minutes);
    assert.equal('totalMinutes' in after, minutes !== undefined);
  }
});

test('a recipe with no time can be given one', async () => {
  const db = household.as(TODD);
  const { totalMinutes: _time, ...untimed } = kept;
  await household.admin(admin => setDoc(doc(admin, 'recipes', 'r1'), untimed));
  const opened = draftOf('Fish & Egg', { ingredients: '1 egg', steps: 'Boil the egg.' });
  await updateRecipe(db, 'r1', opened, { ...structuredClone(opened), time: '45 min' });
  assert.equal((await getDoc(doc(db, 'recipes', 'r1'))).data()!.totalMinutes, 45);
});

test('a preview\'s own library changes and empties the time the same way', () => {
  let stored = JSON.stringify({ version: 1, recipes: [kept] });
  const storage = { getItem: (key: string) => (key === PRACTICE_KEY ? stored : null), setItem: (_key: string, value: string) => { stored = value; } };
  const opened = draftOf('Fish & Egg', { ingredients: '1 egg', steps: 'Boil the egg.', totalMinutes: 10 });
  updatePracticeRecipe(storage, 'r1', opened, { ...structuredClone(opened), time: '2 h' });
  assert.equal(JSON.parse(stored).recipes[0].totalMinutes, 120);
  updatePracticeRecipe(storage, 'r1', { ...opened, time: '120', totalMinutes: 120 }, { ...structuredClone(opened), time: '', totalMinutes: 120 });
  assert.ok(!('totalMinutes' in JSON.parse(stored).recipes[0]));
});
