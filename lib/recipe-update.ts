// Saving an edited recipe over the one kept, in the household library or in a
// preview's practice library. Only what the person changed is written, so
// everything else stays byte for byte as it was stored. The words and their
// reading answer for each other, so another member reads the old recipe or the
// new one. Where two people changed the same thing, the last Save wins.

import { deleteField, doc, runTransaction, type Firestore } from 'firebase/firestore';

import { writeEntry } from './recipe-index.ts';
import { PRACTICE_KEY, readPracticeRecipes } from './practice-library.js';
import { decodeRecipeText, fromStoredRecipe } from './recipe-display.js';
import { draftOf, fieldsToSave, type Draft, type Fields } from './recipe-edit.ts';
import { rebase } from './recipe-rebase.ts';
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

type Changes = Partial<Pick<Recipe, 'title' | 'ingredients' | 'steps' | 'reading' | 'yield' | 'totalMinutes'>>;

/**
 * The person's changes, from the recipe they `opened` to what they `edited`,
 * made to the recipe as it is stored now. So what another member saved in the
 * meantime stays, unless this person changed the same thing.
 */
function mergedChanges(stored: Recipe, opened: Draft, edited: Draft): Changes {
  const shown = fromStoredRecipe(stored);
  const content = shown.content as Omit<Fields, 'title'>;
  const current = draftOf(shown.title, { ...content, totalMinutes: shown.totalMinutes });
  const merged = fieldsToSave(rebase(opened, edited, current));
  if ('problem' in merged) throw new Error(merged.problem);
  return changesTo(stored, { title: shown.title, ingredients: content.ingredients, steps: content.steps, yield: stored.yield, totalMinutes: stored.totalMinutes, reading: content.reading }, merged.fields);
}

/**
 * What to write over `stored`, which shows as `opened`, to make it `edited`. A
 * reading, a yield or a total time of undefined is to be removed.
 */
function changesTo(stored: Recipe, opened: Fields, edited: Fields): Changes {
  // The same checks as for a new recipe, on the words as the person sees them.
  recipeRecord(stored.id, edited, stored.createdAt);
  const changes: Changes = {};
  if (edited.title !== opened.title) changes.title = asStored(edited.title);
  if (edited.yield !== opened.yield) changes.yield = edited.yield;
  if (edited.totalMinutes !== opened.totalMinutes) changes.totalMinutes = edited.totalMinutes;
  if (edited.ingredients === opened.ingredients && edited.steps === opened.steps && sameReading(opened, edited)) return changes;
  const ingredients = storedText(edited.ingredients, stored.ingredients);
  const steps = storedText(edited.steps, stored.steps);
  if (ingredients !== stored.ingredients) changes.ingredients = ingredients;
  if (steps !== stored.steps) changes.steps = steps;
  if (edited.reading ? !sameReading(opened, edited) : stored.reading) changes.reading = edited.reading;
  return changes;
}

/** `library` is the collection the signed-in account keeps its recipes in (lib/test-household.ts). */
export async function updateRecipe(db: Firestore, id: string, opened: Draft, edited: Draft, library = 'recipes'): Promise<void> {
  const ref = doc(db, library, id);
  await runTransaction(db, async transaction => {
    const stored = await transaction.get(ref);
    if (!stored.exists()) throw new Error('There is no recipe to change.');
    const changes = mergedChanges(stored.data() as Recipe, opened, edited);
    if (!Object.keys(changes).length) return;
    // A fact the recipe no longer has is an absent key.
    transaction.update(ref, Object.fromEntries(Object.entries(changes).map(([field, value]) => [field, value ?? deleteField()])));
    writeEntry(transaction, db, library, id);
  });
}

export function updatePracticeRecipe(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string, opened: Draft, edited: Draft): void {
  const recipes: Recipe[] = readPracticeRecipes(storage);
  if (!recipes.some(recipe => recipe.id === id)) throw new Error('There is no recipe to change.');
  const changed = (stored: Recipe) => ({ ...stored, ...mergedChanges(stored, opened, edited) });
  storage.setItem(PRACTICE_KEY, JSON.stringify({ version: 1, recipes: recipes.map(recipe => (recipe.id === id ? changed(recipe) : recipe)) }));
}
