// Saving an edited recipe over the one kept, in the household library or in a
// preview's practice library. Only what the person changed is written, so
// everything else stays byte for byte as it was stored. The words and their
// reading answer for each other, so another member reads the old recipe or the
// new one, never a mix. The last Save of a field wins.

import { deleteField, doc, runTransaction, type Firestore } from 'firebase/firestore';

import { PRACTICE_KEY, readPracticeRecipes } from './practice-library.js';
import { decodeRecipeText } from './recipe-display.js';
import type { Fields } from './recipe-edit.ts';
import { parseReading } from './recipe-reading/shape.js';
import { recipeRecord, type Recipe } from './recipe-record.js';

// Stored text is shown with one level of HTML entities read. Text that would
// change when shown again is escaped, so it reads back as it was typed.
const asStored = (shown: string) => (decodeRecipeText(shown) === shown ? shown : shown.replaceAll('&', '&amp;'));

/** The edited text as it is to be stored: each line that was not changed keeps its stored bytes. */
function storedText(edited: string, stored: string): string {
  if (edited === decodeRecipeText(stored)) return stored;
  const lines = new Map<string, string[]>();
  for (const line of stored.split('\n')) {
    const shown = decodeRecipeText(line);
    lines.set(shown, [...(lines.get(shown) ?? []), line]);
  }
  return edited.split('\n').map(line => lines.get(line)?.shift() ?? asStored(line)).join('\n');
}

const sameReading = (one: Fields, other: Fields) =>
  JSON.stringify(parseReading(one.reading, one.ingredients, one.steps)) === JSON.stringify(parseReading(other.reading, other.ingredients, other.steps));

type Changes = Partial<Pick<Recipe, 'title' | 'ingredients' | 'steps' | 'reading'>>;

/**
 * What to write over `stored`. `opened` is the recipe as the person was shown
 * it and `edited` what they saved. A reading of undefined is to be removed.
 */
function changesTo(stored: Recipe, opened: Fields, edited: Fields): Changes {
  // The same checks as for a new recipe, on the words as the person sees them.
  recipeRecord(stored.id, edited, stored.createdAt);
  const changes: Changes = {};
  if (edited.title !== opened.title) changes.title = asStored(edited.title);
  if (edited.ingredients === opened.ingredients && edited.steps === opened.steps && sameReading(opened, edited)) return changes;
  const ingredients = storedText(edited.ingredients, stored.ingredients);
  const steps = storedText(edited.steps, stored.steps);
  if (ingredients !== stored.ingredients) changes.ingredients = ingredients;
  if (steps !== stored.steps) changes.steps = steps;
  // Against what is stored now, so that the reading written always fits the words written.
  const now = { title: '', ingredients: decodeRecipeText(stored.ingredients), steps: decodeRecipeText(stored.steps), reading: stored.reading };
  if (edited.reading ? !sameReading(now, edited) : stored.reading) changes.reading = edited.reading;
  return changes;
}

export async function updateRecipe(db: Firestore, id: string, opened: Fields, edited: Fields): Promise<void> {
  const ref = doc(db, 'recipes', id);
  await runTransaction(db, async transaction => {
    const stored = await transaction.get(ref);
    if (!stored.exists()) throw new Error('There is no recipe to change.');
    const changes = changesTo(stored.data() as Recipe, opened, edited);
    if (!Object.keys(changes).length) return;
    transaction.update(ref, 'reading' in changes && !changes.reading ? { ...changes, reading: deleteField() } : changes);
  });
}

export function updatePracticeRecipe(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string, opened: Fields, edited: Fields): void {
  const recipes: Recipe[] = readPracticeRecipes(storage);
  if (!recipes.some(recipe => recipe.id === id)) throw new Error('There is no recipe to change.');
  const changed = (stored: Recipe) => ({ ...stored, ...changesTo(stored, opened, edited) });
  storage.setItem(PRACTICE_KEY, JSON.stringify({ version: 1, recipes: recipes.map(recipe => (recipe.id === id ? changed(recipe) : recipe)) }));
}
