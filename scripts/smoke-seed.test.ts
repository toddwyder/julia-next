import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doc, setDoc } from 'firebase/firestore';

import { householdEmulator } from '../lib/household-emulator.ts';
import { fromStoredRecipe } from '../lib/recipe-display.js';
import { recipeRecord } from '../lib/recipe-record.js';
import { isStaple, itemsFromRecipe, type Addable } from '../lib/shopping/from-recipe.ts';
import { combine } from '../lib/shopping/list.ts';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { firestoreFields, SEED_RECIPES, SEED_STAPLES } from './smoke-seed.ts';

test('each seed recipe is a whole recipe the library accepts, reading and all', () => {
  assert.equal(SEED_RECIPES.length, 2);
  for (const recipe of SEED_RECIPES) {
    const { id, createdAt, ...fields } = recipe;
    assert.deepEqual(recipeRecord(id, fields, createdAt), recipe);
  }
});

test('adding both seed recipes gives the checklist that verification needs', () => {
  const items = SEED_RECIPES.flatMap(stored => itemsFromRecipe(fromStoredRecipe(stored) as Addable, 1))
    .map((item, index) => ({ ...item, id: `item-${index}`, done: false, createdAt: `2026-01-01T00:00:00.${String(index).padStart(3, '0')}Z` }));
  const lines = combine(items).map(line => ({
    said: `${line.name}: ${line.amount}`,
    staple: line.items.some(item => isStaple(item, SEED_STAPLES)),
  }));
  assert.deepEqual(lines, [
    { said: 'milk: 1¼ cups', staple: false },
    { said: 'crushed tomatoes: 3 cups', staple: false },
    { said: 'butter: ½ cup', staple: false },
    { said: 'carrots: 5', staple: false },
    { said: 'salt: 1½ teaspoons', staple: true },
    { said: 'butter: 4 ounces', staple: false },
  ]);
});

test('the REST form keeps whole numbers, fractions and missing units apart', () => {
  assert.deepEqual(firestoreFields({ a: 1, b: 0.5, c: null, d: ['x', {}] }), {
    a: { integerValue: '1' }, b: { doubleValue: 0.5 }, c: { nullValue: null },
    d: { arrayValue: { values: [{ stringValue: 'x' }, { mapValue: { fields: {} } }] } },
  });
});

// --setup writes with the project owner's session, which skips the rules, so they are asked here.
test('firestore.rules would take the seed from the test household itself', async () => {
  const household = await householdEmulator();
  try {
    await household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
    const db = household.as({ uid: 'smoke', email: TEST_EMAIL });
    for (const recipe of SEED_RECIPES) await setDoc(doc(db, 'testRecipes', recipe.id), recipe);
    for (const staple of SEED_STAPLES) await setDoc(doc(db, 'testStaples', staple.id), staple);
  } finally {
    await household.stop();
  }
});
