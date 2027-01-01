import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, deleteField, doc, getDoc, getDocs, collection, increment, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

import { householdEmulator, KATINA, STRANGER, TODD } from './household-emulator.ts';
import { deleteRecipe } from './recipe-delete.ts';
import { TEST_EMAIL } from './test-household.ts';

let household: Awaited<ReturnType<typeof householdEmulator>>;
before(async () => { household = await householdEmulator(); });
after(() => household?.stop());
beforeEach(() => household.clear());

const recipe = (id: string, extra = {}) => ({ id, title: 'Coq au Vin', ingredients: '1 chicken', steps: 'Simmer.', createdAt: '2026-10-27T00:00:00.000Z', ...extra });
const stored = (id: string) => household.admin(db => setDoc(doc(db, 'recipes', id), recipe(id)));

test('both household members can read the household list, save a recipe, and read each other\'s recipes', async () => {
  await assertSucceeds(getDoc(doc(household.as(TODD), 'household', 'members')));
  await assertSucceeds(getDoc(doc(household.as(KATINA), 'household', 'members')));
  await assertSucceeds(setDoc(doc(household.as(TODD), 'recipes', 'r1'), recipe('r1')));
  await assertSucceeds(getDoc(doc(household.as(KATINA), 'recipes', 'r1')));
  await assertSucceeds(getDocs(collection(household.as(KATINA), 'recipes')));
});

test('a signed-in Google account outside the household can read and write nothing', async () => {
  await stored('r1');
  const db = household.as(STRANGER);
  await assertFails(getDoc(doc(db, 'household', 'members')));
  await assertFails(getDoc(doc(db, 'recipes', 'r1')));
  await assertFails(getDocs(collection(db, 'recipes')));
  await assertFails(setDoc(doc(db, 'recipes', 'r2'), recipe('r2')));
});

test('a household email that Google has not verified, and a signed-out browser, are refused', async () => {
  await stored('r1');
  for (const db of [household.as(TODD, { verified: false }), household.signedOut()]) {
    await assertFails(getDoc(doc(db, 'household', 'members')));
    await assertFails(getDoc(doc(db, 'recipes', 'r1')));
    await assertFails(setDoc(doc(db, 'recipes', 'r2'), recipe('r2')));
  }
});

test('no browser can change the household list, even a member\'s', async () => {
  const db = household.as(TODD);
  await assertFails(setDoc(doc(db, 'household', 'members'), { emails: [TODD.email, STRANGER.email] }));
  await assertFails(updateDoc(doc(db, 'household', 'members'), { emails: [STRANGER.email] }));
  await assertFails(deleteDoc(doc(db, 'household', 'members')));
});

test('each household writes and reads its own recipe index, one map and nothing else, and never deletes it', async () => {
  await testListed();
  const outsiders = (path: string) => [household.as(STRANGER), household.as(TODD, { verified: false }), household.signedOut()].map(db => doc(db, path, 'all'));
  for (const [path, member, other] of [['recipeIndex', TODD, SMOKE], ['testRecipeIndex', SMOKE, TODD]] as const) {
    const index = doc(household.as(member), path, 'all');
    await assertSucceeds(setDoc(index, { v: { r1: serverTimestamp() } }, { merge: true }));
    await assertSucceeds(setDoc(index, { v: { r1: deleteField() } }, { merge: true }));
    await assertSucceeds(getDoc(index));
    await assertFails(setDoc(index, { v: 'r1' }));
    await assertFails(setDoc(index, { v: {}, more: 1 }));
    await assertFails(setDoc(doc(household.as(member), path, 'other'), { v: {} }));
    await assertFails(deleteDoc(index));
    for (const refused of [...outsiders(path), doc(household.as(other), path, 'all')]) {
      await assertFails(getDoc(refused));
      await assertFails(setDoc(refused, { v: {} }));
    }
  }
});

test('a recipe can be deleted before there is a recipe index, and a first write is still nothing but the map', async () => {
  await testListed();
  for (const [recipes, path, member] of [['recipes', 'recipeIndex', TODD], ['testRecipes', 'testRecipeIndex', SMOKE]] as const) {
    await household.admin(db => setDoc(doc(db, recipes, 'r1'), recipe('r1')));
    const db = household.as(member);
    await assertFails(setDoc(doc(db, path, 'all'), { v: 'r1' }));
    await assertFails(setDoc(doc(db, path, 'all'), { more: 1 }));
    await assertFails(setDoc(doc(db, path, 'all'), { v: {}, more: 1 }));
    await assertSucceeds(deleteRecipe(db, 'r1', recipes));
    await household.admin(async admin => assert.equal((await getDoc(doc(admin, recipes, 'r1'))).exists(), false));
  }
});

test('either member can change a kept recipe', async () => {
  await stored('r1');
  await assertSucceeds(setDoc(doc(household.as(KATINA), 'recipes', 'r1'), recipe('r1', { title: 'Something else' })));
  await assertSucceeds(getDoc(doc(household.as(TODD), 'recipes', 'r1')));
});

test('either member can delete a recipe, one already gone included, and nobody else can', async () => {
  await stored('r1');
  for (const db of [household.as(STRANGER), household.as(SMOKE), household.as(TODD, { verified: false }), household.signedOut()]) {
    await assertFails(deleteDoc(doc(db, 'recipes', 'r1')));
  }
  await assertSucceeds(deleteDoc(doc(household.as(KATINA), 'recipes', 'r1')));
  await assertSucceeds(deleteDoc(doc(household.as(TODD), 'recipes', 'r1')));
});

test('a change must leave a whole recipe with the day it was kept, and only a member may make it', async () => {
  await stored('r1');
  const db = household.as(TODD);
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { title: '  ' })));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { createdAt: '2027-01-01T00:00:00.000Z' })));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { id: 'other-id' })));
  await assertFails(updateDoc(doc(db, 'recipes', 'r1'), { createdBy: TODD.email }));
  await assertFails(setDoc(doc(household.as(STRANGER), 'recipes', 'r1'), recipe('r1', { title: 'Intruder' })));
});

test('only a whole recipe stored under its own id is accepted', async () => {
  const db = household.as(TODD);
  const { steps, ...withoutSteps } = recipe('r1');
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), withoutSteps));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { createdBy: TODD.email })));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('other-id')));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { title: '   ' })));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { ingredients: 12 })));
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { steps: 'x'.repeat(100_001) })));
  await assertSucceeds(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { steps })));
});

test('yield, total time and source are each optional, and refused unless they are real values', async () => {
  const db = household.as(TODD);
  const facts = { yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew?id=4' };
  await assertSucceeds(setDoc(doc(db, 'recipes', 'all'), recipe('all', facts)));
  for (const [name, value] of Object.entries(facts)) await assertSucceeds(setDoc(doc(db, 'recipes', name), recipe(name, { [name]: value })));
  for (const wrong of [
    { yield: null }, { yield: '  ' }, { yield: 4 }, { yield: 'x'.repeat(201) },
    { totalMinutes: null }, { totalMinutes: 0 }, { totalMinutes: 1.5 }, { totalMinutes: '45' }, { totalMinutes: 100_001 },
    { source: null }, { source: 'javascript:alert(1)' }, { source: 'Grandmother' }, { source: 'https://two words.example' }, { source: `https://kitchen.example/${'x'.repeat(2000)}` },
  ]) await assertFails(setDoc(doc(db, 'recipes', 'wrong'), recipe('wrong', wrong)));
});

test('an AI reading is optional, and refused unless it is a version 1 map of two short lists', async () => {
  const db = household.as(TODD);
  const reading = { version: 1, ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: null, name: 'chicken', notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: null }] }] };
  await assertSucceeds(setDoc(doc(db, 'recipes', 'without'), recipe('without')));
  await assertSucceeds(setDoc(doc(db, 'recipes', 'with'), recipe('with', { reading })));
  const pictured = { ...reading, ingredients: [{ ...reading.ingredients[0], icon: 'yellow-onion' }, { ...reading.ingredients[0], id: 'i2', icon: null }] };
  await assertSucceeds(setDoc(doc(db, 'recipes', 'pictured'), recipe('pictured', { reading: pictured })));
  await assertSucceeds(setDoc(doc(db, 'recipes', 'full'), recipe('full', { reading: { ...reading, ingredients: Array(200).fill(reading.ingredients[0]) } })));
  for (const wrong of [
    null, 'read', [reading], { ...reading, version: 2 }, { ...reading, version: '1' }, { version: 1, steps: [] },
    { ...reading, extra: true }, { ...reading, ingredients: {} }, { ...reading, steps: 'Simmer.' },
    { ...reading, ingredients: Array(201).fill(reading.ingredients[0]) }, { ...reading, steps: Array(201).fill(reading.steps[0]) },
  ]) await assertFails(setDoc(doc(db, 'recipes', 'wrong'), recipe('wrong', { reading: wrong })));
  await assertFails(setDoc(doc(db, 'recipes', 'wrong'), recipe('wrong', { reading, readBy: 'someone' })));
});

test('a change cannot touch the source of a kept recipe, with or without new servings or a new time', async () => {
  const facts = { yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew' };
  await household.admin(db => setDoc(doc(db, 'recipes', 'r1'), recipe('r1', facts)));
  const db = household.as(TODD);
  for (const wrong of [{ source: 'https://elsewhere.example/x' }, { createdAt: '2027-01-01T00:00:00.000Z' }, { id: 'r2' }, { createdBy: TODD.email }]) {
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), wrong));
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), { ...wrong, yield: '8 servings' }));
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), { ...wrong, totalMinutes: 5 }));
  }
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { yield: facts.yield, totalMinutes: facts.totalMinutes })));
  await assertSucceeds(updateDoc(doc(db, 'recipes', 'r1'), { title: 'Stew' }));
});

test('either member can change, remove and add the servings, to short text only', async () => {
  await household.admin(db => setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { yield: 'about 4 servings' })));
  for (const person of [TODD, KATINA]) {
    const ref = doc(household.as(person), 'recipes', 'r1');
    await assertSucceeds(updateDoc(ref, { yield: `${person.uid} servings` }));
    await assertSucceeds(updateDoc(ref, { yield: deleteField() }));
    await assertSucceeds(updateDoc(ref, { yield: '6' }));
    for (const wrong of [null, 6, '  ', 'x'.repeat(201)]) await assertFails(updateDoc(ref, { yield: wrong }));
  }
  for (const db of [household.as(STRANGER), household.as(SMOKE), household.as(TODD, { verified: false }), household.signedOut()]) {
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), { yield: '8' }));
  }
});

test('today\'s edit, which never writes the time, still saves a recipe that has one, in both households', async () => {
  await testListed();
  for (const [library, person] of [['recipes', TODD], ['testRecipes', SMOKE]] as const) {
    await household.admin(db => setDoc(doc(db, library, 'r1'), recipe('r1', { yield: '4 servings', totalMinutes: 45 })));
    const ref = doc(household.as(person), library, 'r1');
    await assertSucceeds(updateDoc(ref, { title: 'Stew', ingredients: '2 chickens', steps: 'Roast.', yield: '6 servings' }));
    await assertSucceeds(updateDoc(ref, { yield: deleteField() }));
    assert.equal((await getDoc(ref)).data()!.totalMinutes, 45);
  }
});

test('either member, and the test account, can change, remove and add the total time, to whole minutes only', async () => {
  await testListed();
  for (const [library, person] of [['recipes', TODD], ['recipes', KATINA], ['testRecipes', SMOKE]] as const) {
    await household.admin(db => setDoc(doc(db, library, 'r1'), recipe('r1', { totalMinutes: 45 })));
    const ref = doc(household.as(person), library, 'r1');
    await assertSucceeds(updateDoc(ref, { totalMinutes: 20 }));
    await assertSucceeds(updateDoc(ref, { totalMinutes: deleteField() }));
    assert.ok(!('totalMinutes' in (await getDoc(ref)).data()!));
    await assertSucceeds(updateDoc(ref, { totalMinutes: 90 }));
    for (const wrong of [null, 0, 1.5, '45', 100_001]) await assertFails(updateDoc(ref, { totalMinutes: wrong }));
  }
  for (const db of [household.as(STRANGER), household.as(SMOKE), household.signedOut()]) {
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), { totalMinutes: 5 }));
  }
});

test('the test account can change the servings of its own recipes and no other field it could not before', async () => {
  await testListed();
  await household.admin(db => setDoc(doc(db, 'testRecipes', 'r1'), recipe('r1', { yield: 'about 4 servings', totalMinutes: 45 })));
  const ref = doc(household.as(SMOKE), 'testRecipes', 'r1');
  await assertSucceeds(updateDoc(ref, { yield: '6 servings' }));
  await assertFails(updateDoc(ref, { source: 'https://elsewhere.example/x' }));
});

const item = (id: string, extra = {}) => ({ id, name: 'Milk', aisle: 'dairy', done: false, createdAt: '2026-12-28T00:00:00.000Z', ...extra });
const listed = (id: string, extra = {}) => household.admin(db => setDoc(doc(db, 'shopping', id), item(id, extra)));

test('either member can add to the shopping list, read it, and tick an item the other added', async () => {
  await assertSucceeds(setDoc(doc(household.as(TODD), 'shopping', 's1'), item('s1')));
  await assertSucceeds(getDocs(collection(household.as(KATINA), 'shopping')));
  await assertSucceeds(updateDoc(doc(household.as(KATINA), 'shopping', 's1'), { done: true }));
  await assertSucceeds(updateDoc(doc(household.as(TODD), 'shopping', 's1'), { done: false }));
});

test('nobody outside the household can touch the shopping list', async () => {
  await listed('s1', { done: true });
  for (const db of [household.as(STRANGER), household.as(TODD, { verified: false }), household.signedOut()]) {
    await assertFails(getDocs(collection(db, 'shopping')));
    await assertFails(setDoc(doc(db, 'shopping', 's2'), item('s2')));
    await assertFails(updateDoc(doc(db, 'shopping', 's1'), { done: false }));
    await assertFails(deleteDoc(doc(db, 'shopping', 's1')));
  }
});

test('only a whole shopping item under its own id can be added', async () => {
  const db = household.as(TODD);
  const { aisle, ...without } = item('s1');
  for (const bad of [without, item('other'), item('s1', { name: '   ' }), item('s1', { name: 'x'.repeat(201) }), item('s1', { name: 4 }),
    item('s1', { aisle: 'garage' }), item('s1', { done: 'no' }), item('s1', { quantity: 2 }), item('s1', { createdAt: 1 })]) {
    await assertFails(setDoc(doc(db, 'shopping', 's1'), bad));
  }
  await assertSucceeds(setDoc(doc(db, 'shopping', 's1'), item('s1', { aisle, name: 'x'.repeat(200) })));
});

test('either member can correct an aisle and correct it again; nobody else, and only a whole correction', async () => {
  const gizmo = { id: 'n:gizmo', name: 'gizmo', aisle: 'bakery' };
  await assertSucceeds(setDoc(doc(household.as(TODD), 'aisles', 'n:gizmo'), gizmo));
  await assertSucceeds(setDoc(doc(household.as(KATINA), 'aisles', 'n:gizmo'), { ...gizmo, aisle: 'frozen' }));
  await assertSucceeds(getDocs(collection(household.as(TODD), 'aisles')));
  const { aisle: _aisle, ...without } = gizmo;
  for (const bad of [without, { ...gizmo, id: 'other' }, { ...gizmo, aisle: 'garage' }, { ...gizmo, name: ' ' }, { ...gizmo, by: TODD.email }]) {
    await assertFails(setDoc(doc(household.as(TODD), 'aisles', 'n:gizmo'), bad));
  }
  await assertFails(deleteDoc(doc(household.as(TODD), 'aisles', 'n:gizmo')));
  for (const db of [household.as(STRANGER), household.as(SMOKE), household.signedOut()]) {
    await assertFails(getDocs(collection(db, 'aisles')));
    await assertFails(setDoc(doc(db, 'aisles', 'n:gizmo'), gizmo));
  }
});

test('either member can set the aisle order and go back to the standard one; nobody else, and only a whole order', async () => {
  const order = ['misc', 'produce', 'meat', 'dairy', 'bakery', 'pantry', 'baking', 'canned', 'condiments', 'frozen', 'beverages', 'snacks', 'household'];
  await assertSucceeds(setDoc(doc(household.as(TODD), 'aisleOrder', 'household'), { order }));
  await assertSucceeds(setDoc(doc(household.as(KATINA), 'aisleOrder', 'household'), { order: [...order].reverse() }));
  await assertSucceeds(getDoc(doc(household.as(TODD), 'aisleOrder', 'household')));
  for (const bad of [{}, { order: order.slice(1) }, { order: [...order.slice(1), 'meat'] }, { order: [...order.slice(1), 'garage'] }, { order, by: TODD.email }]) {
    await assertFails(setDoc(doc(household.as(TODD), 'aisleOrder', 'household'), bad));
  }
  await assertFails(setDoc(doc(household.as(TODD), 'aisleOrder', 'other'), { order }));
  for (const db of [household.as(STRANGER), household.signedOut()]) {
    await assertFails(getDoc(doc(db, 'aisleOrder', 'household')));
    await assertFails(setDoc(doc(db, 'aisleOrder', 'household'), { order }));
    await assertFails(deleteDoc(doc(db, 'aisleOrder', 'household')));
  }
  await assertSucceeds(deleteDoc(doc(household.as(TODD), 'aisleOrder', 'household')));
});

test('a change to a shopping item may change only whether it is done', async () => {
  await listed('s1');
  const db = household.as(TODD);
  await assertFails(updateDoc(doc(db, 'shopping', 's1'), { name: 'Beer' }));
  await assertFails(updateDoc(doc(db, 'shopping', 's1'), { done: true, aisle: 'misc' }));
  await assertFails(updateDoc(doc(db, 'shopping', 's1'), { done: 'yes' }));
});

test('a change by hand may change name, aisle and typed amount, counting edits up, in both households', async () => {
  await testListed();
  const from = { recipeId: 'r1', recipe: 'Stew', amount: '200 g', quantity: 200, unit: 'g' };
  for (const [list, person] of [['shopping', KATINA], ['testShopping', SMOKE]] as const) {
    await household.admin(db => setDoc(doc(db, list, 's1'), item('s1', from)));
    const ref = doc(household.as(person), list, 's1');
    await assertSucceeds(updateDoc(ref, { name: 'Oat milk', aisle: 'frozen', edits: 1 }));
    await assertSucceeds(updateDoc(ref, { typed: '', group: 's1', aisle: 'frozen', edits: increment(1) }));
    // Not counted up, not counted at all, or counted down.
    for (const edits of [2, 1]) await assertFails(updateDoc(ref, { name: 'Soy milk', edits }));
    await assertFails(updateDoc(ref, { name: 'Soy milk' }));
    for (const wrong of [
      { done: true }, { id: 's2' }, { createdAt: '2027-01-01T00:00:00.000Z' }, { recipeId: 'r2' }, { recipe: 'Soup' },
      { amount: '1 kg' }, { quantity: 1 }, { unit: 'kg' }, { name: ' ' }, { name: 'x'.repeat(201) }, { aisle: 'garage' },
      { typed: 'x'.repeat(201) }, { typed: 2 }, { group: 7 },
    ]) await assertFails(updateDoc(ref, { ...wrong, edits: 3 }));
  }
});

test('a removal from a line\'s menu and its Undo write removed, done and edits counted up, for members alone', async () => {
  await testListed();
  for (const [list, person] of [['shopping', KATINA], ['testShopping', SMOKE]] as const) {
    await household.admin(db => setDoc(doc(db, list, 's1'), item('s1')));
    const ref = doc(household.as(person), list, 's1');
    for (const wrong of [
      { removed: true, done: true }, { removed: true, done: false, edits: 1 }, { removed: true, edits: 1 }, { removed: 'yes', done: true, edits: 1 },
      { removed: true, done: true, edits: 1, name: 'Soy milk' },
    ]) await assertFails(updateDoc(ref, wrong));
    for (const db of [household.as(STRANGER), household.signedOut()]) await assertFails(updateDoc(doc(db, list, 's1'), { removed: true, done: true, edits: 1 }));
    await assertSucceeds(updateDoc(ref, { removed: true, done: true, edits: increment(1) }));
    // A stale tick or un-tick changes the tick alone, and a removed item un-ticked so can still be cleared.
    await assertSucceeds(updateDoc(ref, { done: false }));
    await assertSucceeds(updateDoc(ref, { removed: false, done: false, edits: increment(1) }));
    // The test household may delete anything, to empty its list.
    if (list === 'shopping') await assertFails(deleteDoc(ref));
    await assertSucceeds(updateDoc(ref, { removed: true, done: true, edits: increment(1) }));
    await assertSucceeds(updateDoc(ref, { done: false }));
    await assertSucceeds(deleteDoc(ref));
  }
});

// The release before writes the whole item to un-tick, without what it never saw.
test('a whole item written un-ticked over a rename or a removal is refused, and the row stays', async () => {
  const db = household.as(TODD);
  for (const newer of [{ name: 'Oat milk', edits: 1, done: true }, { removed: true, edits: 1, done: true }]) {
    await listed('s3', newer);
    await assertFails(setDoc(doc(db, 'shopping', 's3'), item('s3')));
  }
});

// The writes of the app that is live while these rules go out.
test('ticking, un-ticking, adding and clearing still pass, on items with and without the new fields', async () => {
  const db = household.as(TODD);
  for (const extra of [{}, { edits: 2, typed: '2 litres', group: 's1' }]) {
    await assertSucceeds(setDoc(doc(db, 'shopping', 's1'), item('s1', extra)));
    await assertSucceeds(updateDoc(doc(db, 'shopping', 's1'), { done: true }));
    await assertSucceeds(updateDoc(doc(db, 'shopping', 's1'), { done: false }));
    // An un-tick writes the whole item, over one still there.
    await assertSucceeds(updateDoc(doc(db, 'shopping', 's1'), { done: true }));
    await assertSucceeds(setDoc(doc(db, 'shopping', 's1'), item('s1', extra)));
    await assertSucceeds(updateDoc(doc(db, 'shopping', 's1'), { done: true }));
    await assertSucceeds(deleteDoc(doc(db, 'shopping', 's1')));
  }
  // An Undo from a screen that has not seen a change is refused, and the change stays.
  await listed('s2', { done: true, name: 'Oat milk', edits: 1 });
  await assertFails(setDoc(doc(db, 'shopping', 's2'), item('s2')));
});

test('only a ticked shopping item can be deleted, and deleting one already gone is not an error', async () => {
  await listed('open');
  await listed('ticked', { done: true });
  await assertFails(deleteDoc(doc(household.as(TODD), 'shopping', 'open')));
  await assertSucceeds(deleteDoc(doc(household.as(TODD), 'shopping', 'ticked')));
  await assertSucceeds(deleteDoc(doc(household.as(KATINA), 'shopping', 'ticked')));
});

test('writing the whole item un-ticked passes whether it is still there or has been cleared', async () => {
  await listed('s1', { done: true });
  const db = household.as(TODD);
  await assertSucceeds(setDoc(doc(db, 'shopping', 's1'), item('s1')));
  await assertSucceeds(setDoc(doc(db, 'shopping', 'gone'), item('gone')));
});

const SMOKE = { uid: 'smoke', email: TEST_EMAIL };
const testListed = () => household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));

test('the test account reads and writes its own list and recipes, and can empty them', async () => {
  await testListed();
  const db = household.as(SMOKE);
  await assertSucceeds(getDoc(doc(db, 'testHousehold', 'members')));
  await assertSucceeds(setDoc(doc(db, 'testShopping', 'i1'), item('i1')));
  await assertSucceeds(setDoc(doc(db, 'testRecipes', 'r1'), recipe('r1')));
  await assertSucceeds(getDocs(collection(db, 'testShopping')));
  await assertSucceeds(deleteDoc(doc(db, 'testShopping', 'i1')));
  await assertSucceeds(setDoc(doc(db, 'testStaples', 'p1'), { id: 'p1', name: 'Salt', createdAt: '2026-12-28T00:00:00.000Z' }));
  await assertSucceeds(deleteDoc(doc(db, 'testStaples', 'p1')));
  await assertSucceeds(setDoc(doc(db, 'testAisles', 'n:milk'), { id: 'n:milk', name: 'milk', aisle: 'frozen' }));
  await assertSucceeds(getDocs(collection(db, 'testAisles')));
  await assertSucceeds(deleteDoc(doc(db, 'testAisles', 'n:milk')));
  const order = ['misc', 'produce', 'meat', 'dairy', 'bakery', 'pantry', 'baking', 'canned', 'condiments', 'frozen', 'beverages', 'snacks', 'household'];
  await assertSucceeds(setDoc(doc(db, 'testAisleOrder', 'household'), { order }));
  await assertFails(getDoc(doc(db, 'aisleOrder', 'household')));
  await assertFails(getDoc(doc(household.as(TODD), 'testAisleOrder', 'household')));
  // `pnpm smoke` empties a collection by listing it.
  await assertSucceeds(getDocs(collection(db, 'testAisleOrder')));
  await assertFails(getDocs(collection(db, 'aisleOrder')));
  await assertSucceeds(deleteDoc(doc(db, 'testAisleOrder', 'household')));
  await assertFails(getDocs(collection(db, 'staples')));
  await assertSucceeds(deleteDoc(doc(db, 'testRecipes', 'r1')));
  await assertFails(getDocs(collection(household.as(SMOKE, { verified: false }), 'testShopping')));
});

test('the test account reads and writes nothing of the real household, even if put on its list', async () => {
  await testListed();
  await stored('r1');
  await household.admin(db => setDoc(doc(db, 'household', 'members'), { emails: [TODD.email, TEST_EMAIL] }));
  const db = household.as(SMOKE);
  for (const path of ['household/members', 'recipes/r1', 'shopping/i1']) {
    await assertFails(getDoc(doc(db, path)));
  }
  await assertFails(getDocs(collection(db, 'recipes')));
  await assertFails(getDocs(collection(db, 'shopping')));
  await assertFails(setDoc(doc(db, 'recipes', 'r2'), recipe('r2')));
  await assertFails(setDoc(doc(db, 'shopping', 'i2'), item('i2')));
  await assertFails(deleteDoc(doc(db, 'shopping', 'i1')));
});

test('the test account counts its readings on the same daily count, one at a time, and only that', async () => {
  await testListed();
  const db = household.as(SMOKE);
  const day = doc(db, 'usage', 'ai-reads-2026-10-27');
  await assertSucceeds(getDoc(day));
  await assertSucceeds(setDoc(day, { count: 1 }));
  await assertSucceeds(setDoc(day, { count: 2 }));
  await assertFails(setDoc(day, { count: 1 }));
  await assertFails(setDoc(day, { count: 9 }));
  await assertFails(deleteDoc(day));
  await assertFails(getDoc(doc(db, 'usage', 'other')));
  await assertFails(getDoc(doc(household.as(SMOKE, { verified: false }), 'usage', 'ai-reads-2026-10-27')));
});

test('a household member sees nothing of the test household', async () => {
  await testListed();
  const db = household.as(TODD);
  await assertFails(getDoc(doc(db, 'testHousehold', 'members')));
  await assertFails(getDocs(collection(db, 'testShopping')));
  await assertFails(getDocs(collection(db, 'testRecipes')));
  await assertFails(setDoc(doc(db, 'testShopping', 'i1'), item('i1')));
});

test('an item from a recipe may say which recipe and how much, and nothing half said', async () => {
  const db = household.as(TODD);
  const full = { recipeId: 'r1', recipe: 'Soup', amount: '2 cups', quantity: 2, unit: 'cups' };
  await assertSucceeds(setDoc(doc(db, 'shopping', 'f'), item('f', full)));
  await assertSucceeds(setDoc(doc(db, 'shopping', 'n'), item('n', { recipeId: 'r1', recipe: 'Soup' })));
  for (const bad of [{ recipe: 'Soup' }, { recipeId: 'r1' }, { quantity: 2 }, { unit: 'cup' }, { ...full, quantity: -1 }, { ...full, quantity: '2' }, { ...full, amount: 'x'.repeat(201) }]) {
    await assertFails(setDoc(doc(db, 'shopping', 'b'), item('b', bad)));
  }
  await assertFails(updateDoc(doc(db, 'shopping', 'f'), { amount: '9 cups' }));
});

test('members add and remove pantry staples, nobody else can, and the two households stay apart', async () => {
  const staple = (id: string, extra = {}) => ({ id, name: 'Salt', createdAt: '2026-12-28T00:00:00.000Z', ...extra });
  await assertSucceeds(setDoc(doc(household.as(TODD), 'staples', 's1'), staple('s1')));
  await assertSucceeds(getDocs(collection(household.as(KATINA), 'staples')));
  await assertFails(setDoc(doc(household.as(TODD), 'staples', 's2'), staple('s2', { name: '  ' })));
  await assertFails(setDoc(doc(household.as(TODD), 'staples', 's2'), staple('other')));
  await assertFails(updateDoc(doc(household.as(TODD), 'staples', 's1'), { name: 'Beer' }));
  await assertFails(getDocs(collection(household.as(STRANGER), 'staples')));
  await assertFails(deleteDoc(doc(household.as(STRANGER), 'staples', 's1')));
  await assertFails(getDocs(collection(household.as(TODD), 'testStaples')));
  await assertFails(getDocs(collection(household.as(TODD), 'testAisles')));
  await assertSucceeds(deleteDoc(doc(household.as(KATINA), 'staples', 's1')));
});

test('the household may read how voice adding is going, and nothing else of the Keep sync', async () => {
  await household.admin(db => setDoc(doc(db, 'keepSync', 'status'), { startedAt: '2026-10-27T00:00:00.000Z', needsPerson: false }));
  await assertSucceeds(getDoc(doc(household.as(TODD), 'keepSync', 'status')));
  await assertFails(getDoc(doc(household.as(STRANGER), 'keepSync', 'status')));
  await assertFails(setDoc(doc(household.as(TODD), 'keepSync', 'status'), { needsPerson: false }));
  await assertFails(getDoc(doc(household.as(TODD), 'keepImported', 'x')));
});

test('the household may leave the Google sign-in code for the sync, and nobody can read it', async () => {
  const code = { code: 'oauth2_4/abc', email: TODD.email, sentAt: '2026-10-27T00:00:00.000Z' };
  const pending = (db: ReturnType<typeof household.as>) => doc(db, 'keepSignIn', 'pending');
  await assertSucceeds(setDoc(pending(household.as(TODD)), code));
  await assertSucceeds(setDoc(pending(household.as(TODD)), { ...code, code: 'oauth2_4/again' }));
  await assertFails(getDoc(pending(household.as(TODD))));
  await assertFails(setDoc(pending(household.as(STRANGER)), { ...code, email: STRANGER.email }));
  await assertFails(setDoc(pending(household.signedOut()), code));
  await assertFails(setDoc(pending(household.as(TODD)), { ...code, email: KATINA.email }));
  await assertFails(setDoc(pending(household.as(TODD)), { ...code, code: 'something' }));
  await assertFails(setDoc(pending(household.as(TODD)), { ...code, more: 1 }));
});
