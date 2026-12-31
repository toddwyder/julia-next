import { collection, doc, getDoc, getDocFromServer, getDocs, onSnapshot, orderBy, query, runTransaction, type Firestore, type QuerySnapshot } from 'firebase/firestore';

import type { LibrarySource } from './live-library.ts';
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
    return recipe;
  });
}

/** A whole library, newest first. The app listens to it once (lib/live-library.ts). */
export const newestFirst = (db: Firestore, library = 'recipes') => query(collection(db, library), orderBy('createdAt', 'desc'));

/** One collection of recipes as the live library reads it, each recipe as `show` makes it. */
export function librarySource<R>(db: Firestore, library: string, show: (recipe: Recipe) => R, report: LibrarySource<R>['report']): LibrarySource<R> {
  const everything = newestFirst(db, library);
  const answer = (snapshot: QuerySnapshot) => ({ recipes: snapshot.docs.map(stored => show(stored.data() as Recipe)), fromServer: !snapshot.metadata.fromCache });
  return {
    listen: (next, refused) => onSnapshot(everything, { includeMetadataChanges: true }, snapshot => {
      try {
        next(answer(snapshot));
      } catch (thrown) {
        // Reported by the library, as a refusal is: a recipe the screen cannot show.
        refused(thrown);
      }
    }, refused),
    get: async () => answer(await getDocs(everything)),
    report,
  };
}

/**
 * Brings the live list up to date with a transaction this device has just made. A transaction writes
 * past the copy on the device, so the list may not hold its result yet; reading the recipe back from
 * the server does. The write has happened either way, so a failure here is not the write's.
 */
export const catchUp = (db: Firestore, library: string, id: string): Promise<void> =>
  getDocFromServer(doc(db, library, id)).then(() => {}, () => {});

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
