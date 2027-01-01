import { collection, doc, getDoc, getDocs, orderBy, query, runTransaction, type Firestore } from 'firebase/firestore';

import { writeEntry } from './recipe-index.ts';
import { isRecipe, recipeRecord, type Recipe } from './recipe-record.js';

export { newRecipeId } from './recipe-record.js';

// The household library is one Firestore document per recipe at recipes/{id}.
// Text is stored exactly as it was written and never trimmed, split or reflowed.

// Where recipes lived before sign-in: one JSON document in this browser.
export const LIBRARY_KEY = 'julia.recipes.v1';
export const LIBRARY_VERSION = 1;

/**
 * Stores a recipe under `id`, or returns the recipe already stored there. The
 * check and the write are one transaction, so a double tap, or a retry after a
 * connection dropped mid-save, leaves exactly one complete recipe. `library` is
 * the collection the signed-in account keeps its recipes in (lib/test-household.ts).
 */
export async function saveRecipe(db: Firestore, id: string, fields: Parameters<typeof recipeRecord>[1] = {}, createdAt = new Date().toISOString(), library = 'recipes'): Promise<Recipe> {
  const recipe = recipeRecord(id, fields, createdAt);
  const ref = doc(db, library, id);
  return runTransaction(db, async transaction => {
    const stored = await transaction.get(ref);
    if (stored.exists()) return stored.data() as Recipe;
    transaction.set(ref, recipe);
    writeEntry(transaction, db, library, id);
    return recipe;
  });
}

/**
 * Recipes newest first. `search` matches any part of a title, ignoring case;
 * an empty or whitespace-only search returns everything.
 */
export async function listRecipes(db: Firestore, search = ''): Promise<Recipe[]> {
  const needle = String(search).trim().toLowerCase();
  const snapshot = await getDocs(query(collection(db, 'recipes'), orderBy('createdAt', 'desc')));
  const recipes = snapshot.docs.map(stored => stored.data() as Recipe);
  if (needle === '') return recipes;
  return recipes.filter(recipe => recipe.title.toLowerCase().includes(needle));
}

export async function getRecipe(db: Firestore, id: string): Promise<Recipe | null> {
  const stored = await getDoc(doc(db, 'recipes', id));
  return stored.exists() ? stored.data() as Recipe : null;
}

/**
 * Reads the recipes this browser kept before sign-in. Unreadable or unknown
 * data throws: a caller that cannot understand what is on the device must
 * never remove it.
 */
export function readBrowserRecipes(storage: Pick<Storage, 'getItem'>): Recipe[] {
  const stored = storage.getItem(LIBRARY_KEY);
  if (stored === null || stored === undefined) return [];
  let document;
  try {
    document = JSON.parse(stored);
  } catch {
    throw new Error(`${LIBRARY_KEY} does not hold readable JSON, so it was left untouched.`);
  }
  if (!document || typeof document !== 'object' || document.version !== LIBRARY_VERSION
    || !Array.isArray(document.recipes) || !document.recipes.every(isRecipe)) {
    throw new Error(`${LIBRARY_KEY} does not hold a version ${LIBRARY_VERSION} recipe library, so it was left untouched.`);
  }
  return document.recipes;
}

/**
 * Moves this browser's recipes into the household library, then removes them
 * from the browser. Each recipe keeps its id, so a move that is interrupted and
 * run again, or run from two tabs at once, stores each recipe once. Answers
 * how many recipes this browser held.
 */
export async function moveBrowserRecipes(db: Firestore, storage: Pick<Storage, 'getItem' | 'removeItem'>): Promise<number> {
  const recipes = readBrowserRecipes(storage);
  for (const recipe of recipes) await saveRecipe(db, recipe.id, recipe, recipe.createdAt);
  storage.removeItem(LIBRARY_KEY);
  return recipes.length;
}
