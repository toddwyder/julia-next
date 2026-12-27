// The recipe screen and cook mode at another number of servings. Each function
// takes what the screen already shows and changes the amounts in it, so where an
// amount goes is decided by the recipe as written, and nothing is stored.

import { cookStep } from './cook-step.ts';
import { projectAmounts, readingAmounts } from './recipe-display.js';
import { pluralizeName } from './recipe-reading/pluralize.js';
import type { Reading } from './recipe-reading/shape.js';
import { agreeWord, countedNames, measureOf, noteRange, scaleAmount, scaleLine, scaleStepText, tooBig } from './scale.ts';
import { namedIngredients } from './step-amounts.js';

export type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null; heading?: boolean; icon?: string };
export type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Step = { id: string; instruction: string };
type Written = { ingredients: string; steps: string; reading?: Reading };
type Measured = { us: { value: number; unit: string } } | { text: string };
export type Linked = { baseServings: number; ingredients: { id: string; name: string; amount: Measured }[]; steps: { id: string; portions: { ingredientId: string; share: number }[] }[] };
type Match = { key: string; id: string | number; amount: string };

/** The ingredient text at `factor` times the recipe. */
export function scaledLines(text: string, factor: number): string {
  return text.split('\n').map(line => scaleLine(line, factor)).join('\n');
}

/** `readingAmounts` at `factor` times the recipe. */
export function scaledReading(reading: Reading, factor: number): { ingredients: Row[]; steps: Map<string, Row[]> } {
  const shown: { ingredients: Row[]; steps: Map<string, Row[]> } = readingAmounts(reading);
  if (factor === 1) return shown;
  const byId = new Map(reading.ingredients.map(ingredient => [ingredient.id, ingredient]));
  const scaled = (row: Row, share: number | null): Row => {
    const { quantity, unit, name } = byId.get(row.ingredientId)!;
    if (row.heading || quantity === null || share === null || tooBig(quantity * share * factor)) return row;
    const amount = scaleAmount(quantity * share, unit, factor);
    const named = unit === null ? pluralizeName(name, amount.value) : row.name;
    const range = row.notes ? noteRange(row.notes, quantity, unit, factor * share) : null;
    if (range) return { ...row, name: named, amount: range.amount, notes: range.rest };
    // Beside a measure a note may add to it; beside a count it is the size of each one.
    const noted = unit !== null && measureOf(unit) && row.notes ? scaleStepText(row.notes, factor, []) : row.notes;
    return { ...row, name: named, amount: amount.text, notes: noted };
  };
  const steps = new Map(reading.steps.map((step): [string, Row[]] => {
    const id = `written-${step.line}`;
    return [id, shown.steps.get(id)!.map((row, i) => scaled(row, step.uses[i].share))];
  }));
  return { ingredients: shown.ingredients.map(row => scaled(row, 1)), steps };
}

/** `projectAmounts` for a linked recipe at `factor` times the recipe. */
export function scaledLinked(content: Linked, factor: number) {
  const shown: { ingredients: Row[]; steps: { stepId: string; ingredients: Row[] }[] } = projectAmounts(content as never, { servings: content.baseServings, units: 'us' });
  if (factor === 1) return shown;
  const byId = new Map(content.ingredients.map(ingredient => [ingredient.id, ingredient]));
  const scaled = (row: Row, share: number): Row => {
    const { amount } = byId.get(row.ingredientId)!;
    return 'text' in amount || tooBig(amount.us.value * share * factor) ? row : { ...row, amount: scaleAmount(amount.us.value * share, amount.us.unit, factor).text };
  };
  return {
    ingredients: shown.ingredients.map(row => scaled(row, 1)),
    steps: shown.steps.map((step, index) => ({ ...step, ingredients: step.ingredients.map((row, i) => scaled(row, content.steps[index].portions[i].share)) })),
  };
}

const BARE = /^[\d,]*½?$/;

/**
 * The words of a step at `factor` times the recipe: amounts written in them
 * change, and a name after a changed count agrees with it. Pieces that are
 * amounts already carry the number to show.
 */
export function scaledPieces(pieces: Piece[], factor: number, counted: string[]): Piece[] {
  if (factor === 1) return pieces;
  return pieces.map((piece, index) => {
    if (piece.amount) return piece;
    const before = pieces[index - 1];
    let text = scaleStepText(piece.text!, factor, counted);
    if (before?.amount && !before.after && BARE.test(before.amount)) {
      const word = before.key!.split(/\s+/).at(-1)!;
      // "2-inch piece ginger" counts nothing, so its noun stays.
      if (!counted.some(name => agreeWord(name, 1) === agreeWord(word, 1))) return { ...piece, text };
      const many = before.amount !== '1' && before.amount !== '½';
      text = text.replace(new RegExp(`^((?:[\\p{L}-]+\\s+){0,3}?)(${agreeWord(word, 1)}|${agreeWord(word, 2)})(?![\\p{L}])`, 'iu'),
        (_, lead: string, name: string) => `${lead}${agreeWord(name, many ? 2 : 1)}`);
    }
    return { ...piece, text };
  });
}

/**
 * `cookStep` at `factor` times the recipe. Where it cannot be scaled it stays as
 * written: a cook is never left without the step.
 */
export function scaledCookStep(content: Written, step: Step, factor: number): { pieces: Piece[]; rows?: Row[] } {
  if (factor === 1) return cookStep(content, step);
  try {
    const { pieces, rows } = cookStep(content, step, factor);
    const counted = countedNames(content.ingredients);
    // With no reading the amounts are already the ingredient list's own.
    if (!rows) return { pieces: scaledPieces(pieces, factor, counted) };
    // With one, each placed amount is swapped for the same row's in the scaled list.
    const scaledRows = scaledReading(content.reading!, factor).steps.get(step.id)!;
    const matched: Match[] = namedIngredients(rows);
    const swapped = pieces.map(piece => {
      if (!piece.amount) return piece;
      const id = matched.find(item => item.key === piece.key && item.amount === piece.amount)?.id;
      return { ...piece, amount: scaledRows.find(row => row.ingredientId === id)?.amount ?? piece.amount };
    });
    return { pieces: scaledPieces(swapped, factor, counted), rows: scaledRows };
  } catch {
    return cookStep(content, step);
  }
}
