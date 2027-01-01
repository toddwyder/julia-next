// Deleting a kept recipe from the household library, or from a preview's practice library. Only the
// recipe goes: a shopping item from it carries the recipe's title itself, so it stays as it is.

import { doc, runTransaction, type Firestore } from 'firebase/firestore';

import { PRACTICE_KEY, readPracticeRecipes } from './practice-library.js';
import { writeEntry } from './recipe-index.ts';
import type { Recipe } from './recipe-record.js';

/**
 * A transaction, so that with no connection it fails instead of being queued: a plain delete would
 * take the recipe off this device at once and say nothing if the server later refused it. Deleting
 * one already gone succeeds, so two members may delete the same recipe.
 */
export async function deleteRecipe(db: Firestore, id: string, collection: string): Promise<void> {
  await runTransaction(db, async transaction => {
    transaction.delete(doc(db, collection, id));
    writeEntry(transaction, db, collection, id, { gone: true });
  });
}

export function deletePracticeRecipe(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string): void {
  const recipes: Recipe[] = readPracticeRecipes(storage);
  storage.setItem(PRACTICE_KEY, JSON.stringify({ version: 1, recipes: recipes.filter(recipe => recipe.id !== id) }));
}
