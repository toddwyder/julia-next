// What the edit screen holds, and what Save makes of it. The recipe's words and its
// AI reading answer for each other line by line, so both are rebuilt together.

import { editedReading } from './import-review.ts';
import { readingAmounts } from './recipe-display.js';
import { MAX_TITLE_LENGTH } from './recipe-record.js';
import type { Reading, ReadIngredient, ReadStep } from './recipe-reading/shape.js';
import { isHeading } from './recipe-reading/shape.js';
import { INGREDIENT_ICONS } from './ingredient-icons-list.js';
import { enteredYield, SERVINGS_PROBLEM, servingsBox } from './servings.ts';
import { linkSteps } from './step-links.ts';
import { parseTotalTime, TOTAL_TIME_PROBLEM } from './total-time.ts';

export type IngredientEdit = { quantity?: string; unit?: string; name?: string; icon?: string | null };

/** One line of the ingredients. `read` is what Julia read in it, or null with no reading or a blank line. */
export type IngredientRow = { key: string; words: string; original: string; blank: boolean; added: boolean; read: ReadIngredient | null };
/** One line of the preparation. `original` is its words when the recipe was opened. */
export type StepRow = { key: string; words: string; original: string; blank: boolean; uses: ReadStep['uses'] };

export type Draft = {
  title: string;
  /** The words the recipe keeps for what it makes, such as "about 24 bars"; null where it has none. */
  yield: string | null;
  /** The Servings box: the number in those words, or what the person typed instead. */
  servings: string;
  /** The total time the recipe keeps, in minutes; null where it has none. */
  totalMinutes: number | null;
  /** The Total time box. */
  time: string;
  hasReading: boolean;
  /** The share of each ingredient all the steps took together when opened. */
  totals: Record<string, number>;
  ingredients: IngredientRow[];
  steps: StepRow[];
  /** Changes to what Julia read, by ingredient id, as on the review screen. */
  edits: Record<string, IngredientEdit>;
};

type Content = { ingredients: string; steps: string; yield?: string | null; totalMinutes?: number | null; reading?: Reading };

export function draftOf(title: string, { ingredients, steps, yield: made = null, totalMinutes = null, reading }: Content): Draft {
  const read = new Map(reading?.ingredients.map(item => [item.line, item]));
  const uses = new Map(reading?.steps.map(item => [item.line, item.uses]));
  return {
    title,
    yield: made,
    servings: servingsBox(made),
    totalMinutes,
    time: timeBox(totalMinutes),
    hasReading: Boolean(reading),
    edits: {},
    totals: (reading?.steps.flatMap(step => step.uses) ?? []).reduce<Record<string, number>>(
      (sums, { ingredientId: id, share }) => ({ ...sums, [id]: (sums[id] ?? 0) + (share ?? 0) }), {}),
    ingredients: ingredients.split('\n').map((words, line) => ({ key: `i${line}`, words, original: words, blank: !words.trim(), added: false, read: read.get(line) ?? null })),
    steps: steps.split('\n').map((words, line) => ({ key: `s${line}`, words, original: words, blank: !words.trim(), uses: uses.get(line) ?? [] })),
  };
}

/** What the Total time box shows for the minutes kept. */
export const timeBox = (minutes: number | null) => (minutes === null ? '' : String(minutes));

const fold = (text: string) => text.toLowerCase().trim().replace(/s$/, '');

/** The icon whose own name this is, so a typed "lemon" shows the lemons. Null shows the basket. */
export function iconNamed(name: string): string | null {
  if (!name.trim()) return null;
  return Object.entries(INGREDIENT_ICONS as Record<string, string>).find(([, shown]) => fold(shown) === fold(name))?.[0] ?? null;
}

/** A new, empty ingredient line. `id` must not be one the reading already uses. */
export function addedIngredient(draft: Draft, id: string): IngredientRow {
  const read = draft.hasReading ? { id, line: -1, quantity: null, unit: null, name: '', notes: null, icon: null } : null;
  return { key: id, words: '', original: '', blank: false, added: true, read };
}

export const addedStep = (key: string): StepRow => ({ key, words: '', original: '', blank: false, uses: [] });

/** What the icon button shows: the one picked, else for a new line the one its name matches. */
export function shownIcon(row: IngredientRow, edit: IngredientEdit = {}): string | null | undefined {
  if (edit.icon !== undefined) return edit.icon;
  return row.added ? iconNamed(edit.name ?? '') : row.read?.icon;
}

/** An ingredient as a line of the recipe, for one whose amount or name was changed. */
function written(ingredient: ReadIngredient): string {
  const [row] = readingAmounts({ version: 1, ingredients: [ingredient], steps: [] }).ingredients;
  const { amount = '', name, notes } = row as { amount?: string; name: string; notes?: string | null };
  const aside = notes ? `${/^or\b/i.test(notes) ? ' ' : ', '}${notes}` : '';
  // With no amount the screens show no unit, but the line keeps the one typed.
  return `${[amount || ingredient.unit, name].filter(Boolean).join(' ')}${aside}`;
}

export type Fields = { title: string; ingredients: string; steps: string; yield?: string; totalMinutes?: number; reading?: Reading };
export type Checked = { fields: Fields } | { problem: string };

/** The fields Save stores, or a plain sentence about what to put right. */
export function fieldsToSave(draft: Draft): Checked {
  const { title, hasReading, edits } = draft;
  if (!title.trim()) return { problem: 'A recipe needs a title.' };
  if (title.length > MAX_TITLE_LENGTH) return { problem: 'That title is too long. Shorten it before you save.' };

  // A box left as it was keeps the words as they are, "about" included.
  const made = draft.servings === servingsBox(draft.yield) ? draft.yield : enteredYield(draft.yield, draft.servings);
  if (made === undefined) return { problem: SERVINGS_PROBLEM };
  // As with servings, a box left as it was keeps what is there.
  const minutes = draft.time === timeBox(draft.totalMinutes) ? draft.totalMinutes : parseTotalTime(draft.time);
  if (minutes === undefined) return { problem: TOTAL_TIME_PROBLEM };

  const lines: { words: string; read: ReadIngredient | null }[] = [];
  const before: ReadIngredient[] = [];
  for (const row of draft.ingredients) {
    if (row.read && !row.added) before.push(row.read);
    if (row.blank) {
      lines.push({ words: row.words, read: null });
      continue;
    }
    if (!row.read || isHeading(row.read)) {
      const words = row.words.replace(/\s*\n\s*/g, ' ');
      const renamed = row.read && words !== row.original ? { ...row.read, name: words.trim().replace(/\s*:$/, '') } : row.read;
      if (words.trim()) lines.push({ words, read: renamed });
      continue;
    }
    const edit = row.added ? { ...edits[row.read.id], icon: shownIcon(row, edits[row.read.id]) ?? null } : edits[row.read.id];
    const { reading, badAmounts } = editedReading({ version: 1, ingredients: [row.read], steps: [] }, edit ? { [row.read.id]: edit } : {});
    if (badAmounts.length) return { problem: 'One amount is not a number. Fix it, or empty it, before you save.' };
    const [read] = reading.ingredients;
    const reworded = row.added || read.quantity !== row.read.quantity || read.unit !== row.read.unit || read.name !== row.read.name;
    // A name Julia left empty is not the person's to fix unless they changed the line.
    if (!read.name && reworded) {
      if (row.added && read.quantity === null && !read.unit) continue;
      return { problem: 'Every ingredient needs a name. Fill it in, or remove that line.' };
    }
    lines.push({ words: reworded ? written(read) : row.words, read });
  }

  const steps = draft.steps.map(step => ({ ...step, words: step.words.replace(/\s*\n\s*/g, ' ') })).filter(step => step.blank || step.words.trim());
  const ingredientText = lines.map(line => line.words).join('\n');
  const stepText = steps.map(step => step.words).join('\n');
  if (!ingredientText.trim() && !stepText.trim()) return { problem: 'Add the ingredients or the preparation before you save.' };
  const fields = { title, ingredients: ingredientText, steps: stepText, ...(made === null ? {} : { yield: made }), ...(minutes === null ? {} : { totalMinutes: minutes }) };
  if (!hasReading) return { fields };

  const ingredients = lines.flatMap(({ read }, line) => (read ? [{ ...read, line }] : []));
  const cooked = steps.map((step, line) => ({ ...step, line })).filter(step => !step.blank);
  const uses = linkSteps(cooked, before, ingredients, draft.totals);
  return { fields: { ...fields, reading: { version: 1, ingredients, steps: cooked.map(({ line }, index) => ({ line, uses: uses[index] })) } } };
}
