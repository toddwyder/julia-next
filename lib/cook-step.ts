// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts.

import { writtenCookStep } from './recipe-display.js';
import type { Reading } from './recipe-reading/shape.js';
import { claim, mentions } from './step-links.ts';

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// Spellings the amount matcher does not read, written the way it does. Line
// breaks stay, so a reading still fits its lines.
const readable = (ingredients: string) => ingredients
  .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
  .replace(/\btbls\b\.?/gi, 'tbsp')
  .replace(/\bpts\b\.?/gi, 'pint')
  .replace(/[⅙⅚⅕⅖⅗⅘]/g, part => ` ${SIXTHS_AND_FIFTHS[part]}`)
  .replace(/^ /gm, '');
const SIXTHS_AND_FIFTHS: Record<string, string> = { '⅙': '1/6', '⅚': '5/6', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5' };

export function cookStep(given: Content, step: { id: string; instruction: string }): { pieces: Piece[]; rows?: Row[] } {
  const content = { ...given, ingredients: readable(given.ingredients) };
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
  const pieces = cooked.pieces.map(piece => (piece.text === undefined ? piece : { ...piece, text: piece.text.replace(/_+/g, () => hidden.shift()!) }));
  return { ...cooked, pieces };
}
