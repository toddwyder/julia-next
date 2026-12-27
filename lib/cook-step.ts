// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts.

import { writtenCookStep } from './recipe-display.js';
import type { Reading } from './recipe-reading/shape.js';
import { mixedAmount } from './scale.ts';
import { claim, mentions } from './step-links.ts';

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// Spellings the amount matcher does not read, written the way it does. Line
// breaks stay, so a reading still fits its lines.
const readable = (ingredients: string) => ingredients
  .replace(/\u2044/g, '/')
  .replace(/\u2212/g, '-')
  .replace(/(?<![\d/.])(\d+)-(?=[1-7]\/[2-8](?!\d))/g, '$1 ')
  .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
  .replace(/\btbls\b\.?/gi, 'tbsp')
  .replace(/\bpts\b\.?/gi, 'pint')
  .replace(/[⅙⅚⅕⅖⅗⅘]/g, part => ` ${SIXTHS_AND_FIFTHS[part]}`)
  .replace(/^ /gm, '');
const SIXTHS_AND_FIFTHS: Record<string, string> = { '⅙': '1/6', '⅚': '5/6', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5' };

// The matcher reads one measure, so a mixed one such as "1 lb 4 oz" stands in as
// a number of its own while the amounts are placed.
const STAND_IN = 8_800_000;
function mixedStandIns(ingredients: string): { ingredients: string; restore: (amount: string) => string } {
  const amounts: string[] = [];
  const lines = ingredients.split('\n').map(line => {
    const mixed = mixedAmount(line);
    if (!mixed) return line;
    amounts.push(mixed.amount);
    return `${line.slice(0, mixed.from)}${STAND_IN + amounts.length - 1}${line.slice(mixed.from + mixed.amount.length)}`;
  });
  return { ingredients: lines.join('\n'), restore: amount => amounts.reduce((said, mixed, i) => said.replace(String(STAND_IN + i), mixed), amount) };
}

export function cookStep(given: Content, step: { id: string; instruction: string }): { pieces: Piece[]; rows?: Row[] } {
  const spelled = readable(given.ingredients);
  // A reading gives its own amounts, and its words must stay as they were read.
  const { ingredients: matched, restore } = given.reading ? { ingredients: spelled, restore: (amount: string) => amount } : mixedStandIns(spelled);
  const content = { ...given, ingredients: matched };
  const { instruction } = step;
  const ingredients = content.reading?.ingredients ?? [];
  // Each clause of the step, judged on its own.
  const clauses = instruction.split(/(\bthen\b|[.!?;](?=\s|$))/i);
  let at = 0;
  const found = clauses.map(clause => {
    const start = at;
    at += clause.length;
    return mentions(clause, ingredients).map(mention => ({
      id: mention.id, from: start + mention.from, to: start + mention.to,
      untouched: claim(clause, ingredients.find(item => item.id === mention.id)!, ingredients) === 'untouched',
    }));
  }).flat().sort((a, b) => a.from - b.from);
  let masked = instruction;
  const hidden: string[] = [];
  for (const { id, from, to, untouched } of found) {
    if (!untouched || !found.some(other => other.id === id && !other.untouched)) continue;
    hidden.push(instruction.slice(from, to));
    masked = masked.slice(0, from) + '_'.repeat(to - from) + masked.slice(to);
  }
  const cooked = writtenCookStep(content, { ...step, instruction: masked }) as { pieces: Piece[]; rows?: Row[] };
  // The hidden words go back into the pieces in the order they came out.
  const pieces = cooked.pieces.map(piece => (piece.text === undefined
    ? { ...piece, amount: restore(piece.amount!) }
    : { ...piece, text: piece.text.replace(/_+/g, () => hidden.shift()!) }));
  return { ...cooked, pieces };
}
