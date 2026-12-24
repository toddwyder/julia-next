import { isRecipe, recipeRecord } from './recipe-record.js';

// A preview's own library: the recipes a visitor imports there, kept in this
// browser and nowhere else. The key is not julia.recipes.v1 on purpose, because
// signing in moves whatever is under that key into the household library.
export const PRACTICE_KEY = 'julia.practice-library.v1';
const VERSION = 1;

/**
 * Data this cannot read throws, so it is never written over.
 * @param {{ getItem: (key: string) => string | null }} storage
 * @returns {import('./recipe-record.js').Recipe[]}
 */
export function readPracticeRecipes(storage) {
  const stored = storage.getItem(PRACTICE_KEY);
  if (stored === null) return [];
  const library = JSON.parse(stored);
  if (library?.version !== VERSION || !Array.isArray(library.recipes) || !library.recipes.every(isRecipe)) {
    throw new Error(`${PRACTICE_KEY} does not hold a version ${VERSION} library, so it was left untouched.`);
  }
  return library.recipes;
}

/**
 * Keeps a recipe under `id`, or returns the one already kept there, the same
 * promise saveRecipe makes for the household library.
 * @param {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} storage
 */
export function keepPracticeRecipe(storage, id, fields, createdAt = new Date().toISOString()) {
  const recipe = recipeRecord(id, fields, createdAt);
  const recipes = readPracticeRecipes(storage);
  const kept = recipes.find(stored => stored.id === id);
  if (kept) return kept;
  storage.setItem(PRACTICE_KEY, JSON.stringify({ version: VERSION, recipes: [...recipes, recipe] }));
  return recipe;
}
