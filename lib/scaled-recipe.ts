// The recipe screen and cook mode at another number of servings. Only ingredient
// lines and a reading's rows are scaled, never a step's sentences, and nothing
// is stored.

import { cookStep } from './cook-step.ts';
import { projectAmounts, readingAmounts } from './recipe-display.js';
import { pluralizeName } from './recipe-reading/pluralize.js';
import type { Reading } from './recipe-reading/shape.js';
import { noteEquivalent, noteRange, scaleAmount, scaleLine, tooBig } from './scale.ts';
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
    const notes = range ? range.rest : row.notes && noteEquivalent(row.notes, unit, factor * share);
    return { ...row, name: named, amount: range?.amount ?? amount.text, notes };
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

/**
 * `cookStep` at `factor` times the recipe. A step's sentences stay as written:
 * with a reading, the amount placed in front of an ingredient is the one the
 * list shows; with none, no amounts are placed.
 */
export function scaledCookStep(content: Written, step: Step, factor: number): { pieces: Piece[]; rows?: Row[] } {
  if (factor === 1) return cookStep(content, step);
  if (!content.reading) return { pieces: [{ text: step.instruction }] };
  // Where an amount goes is decided by the recipe as written.
  const { pieces, rows } = cookStep(content, step);
  const scaledRows = scaledReading(content.reading, factor).steps.get(step.id)!;
  const matched: Match[] = namedIngredients(rows);
  const swapped = pieces.map(piece => {
    if (!piece.amount) return piece;
    const id = matched.find(item => item.key === piece.key && item.amount === piece.amount)?.id;
    return { ...piece, amount: scaledRows.find(row => row.ingredientId === id)?.amount ?? piece.amount };
  });
  return { pieces: swapped, rows: scaledRows };
}
