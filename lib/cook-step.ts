// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts.

import { writtenCookStep } from './recipe-display.js';
import type { Reading } from './recipe-reading/shape.js';
import { agreeWord, leadingAmount, scaleLine, type Leading } from './scale.ts';
import { claim, mentions } from './step-links.ts';

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// The amount matcher only places amounts; it reads none. Each line's amount is
// the one the ingredient list reads and scales, standing in as a number of its
// own while the matcher finds where it belongs.
const STAND_IN = 8_800_000;
function standIns(ingredients: string, factor: number): { ingredients: string; restore: (amount: string) => string } {
  const read: Leading[] = [];
  const lines = ingredients.split('\n').map(line => {
    // What the matcher sets aside: notes in brackets and footnote marks.
    const found = leadingAmount(line.replace(/\([^)]*\)/g, ' ').replace(/\*+/g, '').replace(/\s{2,}/g, ' '), factor);
    if (!found) return line;
    read.push(found);
    return `${found.lead}${STAND_IN + read.length - 1} ${found.rest.trimStart()}`;
  });
  const restore = (amount: string) => amount.replace(/(88\d{5})( \p{L}+)?(,[\s\S]*)?/u, (_, number: string, noun = '', aside = '') => {
    const { amount: said, count } = read[Number(number) - STAND_IN];
    // "Juice of 1 lemon" is shown as "1 lemon", and the noun agrees; a note beside the amount scales as the list's does.
    return `${said}${noun && count !== null ? ` ${agreeWord(noun.trim(), count)}` : noun}${aside && scaleLine(aside, factor)}`;
  });
  return { ingredients: lines.join('\n'), restore };
}

/** `factor` scales the amounts of a recipe with no reading; a reading's are scaled from its rows. */
export function cookStep(given: Content, step: { id: string; instruction: string }, factor = 1): { pieces: Piece[]; rows?: Row[] } {
  // A reading gives its own amounts, and its words must stay as they were read.
  const { ingredients: matched, restore } = given.reading ? { ingredients: given.ingredients, restore: (amount: string) => amount } : standIns(given.ingredients, factor);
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
