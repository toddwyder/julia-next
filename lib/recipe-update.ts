// Saving an edited recipe over the one kept, in the household library or in a
// preview's practice library. The whole record is written at once, so another
// member reads the old recipe or the new one, never a mix. The last Save wins.

import { doc, runTransaction, type Firestore } from 'firebase/firestore';

import { PRACTICE_KEY, readPracticeRecipes } from './practice-library.js';
import type { Fields } from './recipe-edit.ts';
import { recipeRecord, type Recipe } from './recipe-record.js';

/** What was edited, over what was kept. Facts not edited stay; a reading left out is gone. */
function edited(stored: Recipe, changes: Fields): Recipe {
  return recipeRecord(stored.id, { ...stored, reading: undefined, ...changes }, stored.createdAt);
}

export async function updateRecipe(db: Firestore, id: string, changes: Fields): Promise<void> {
  const ref = doc(db, 'recipes', id);
  await runTransaction(db, async transaction => {
    const stored = await transaction.get(ref);
    if (!stored.exists()) throw new Error('There is no recipe to change.');
    transaction.set(ref, edited(stored.data() as Recipe, changes));
  });
}

export function updatePracticeRecipe(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string, changes: Fields): void {
  const recipes: Recipe[] = readPracticeRecipes(storage);
  if (!recipes.some(recipe => recipe.id === id)) throw new Error('There is no recipe to change.');
  storage.setItem(PRACTICE_KEY, JSON.stringify({ version: 1, recipes: recipes.map(recipe => (recipe.id === id ? edited(recipe, changes) : recipe)) }));
}
