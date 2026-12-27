import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, setDoc, updateDoc } from 'firebase/firestore';

import { householdEmulator, KATINA, STRANGER, TODD } from './household-emulator.ts';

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

test('either member can change a kept recipe, and nobody can delete it', async () => {
  await stored('r1');
  await assertSucceeds(setDoc(doc(household.as(KATINA), 'recipes', 'r1'), recipe('r1', { title: 'Something else' })));
  await assertSucceeds(getDoc(doc(household.as(TODD), 'recipes', 'r1')));
  await assertFails(deleteDoc(doc(household.as(TODD), 'recipes', 'r1')));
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

test('a change cannot touch the source, yield or total time of a kept recipe', async () => {
  const facts = { yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew' };
  await household.admin(db => setDoc(doc(db, 'recipes', 'r1'), recipe('r1', facts)));
  const db = household.as(TODD);
  for (const wrong of [{ yield: '8' }, { totalMinutes: 5 }, { source: 'https://elsewhere.example/x' }]) {
    await assertFails(updateDoc(doc(db, 'recipes', 'r1'), wrong));
  }
  await assertFails(setDoc(doc(db, 'recipes', 'r1'), recipe('r1', { yield: facts.yield, totalMinutes: facts.totalMinutes })));
  await assertSucceeds(updateDoc(doc(db, 'recipes', 'r1'), { title: 'Stew' }));
});
