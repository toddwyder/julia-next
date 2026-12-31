// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts. So are the words for what is not
// there, "no molasses left", and for what is left over, "the remaining molasses", which the whole
// amount is not.

import { writtenCookStep } from './recipe-display.js';
import type { Reading } from './recipe-reading/shape.js';
import { claim, mentions } from './step-links.ts';

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// Up to three words after "no", "without" or "remaining", up to the first word that ends the thing named.
const GONE = /\b(?:no|without|remaining)\s+(?:(?!(?:the|a|an|and|or|in|on|of|to|from|then|until|left)\b)[\p{L}-]+[^\S\n]*){1,3}/giu;

export function cookStep(content: Content, step: { id: string; instruction: string }): { pieces: Piece[]; rows?: Row[] } {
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
  const dusting = found.filter(({ id, untouched }) => untouched && found.some(other => other.id === id && !other.untouched));
  const gone = [...instruction.matchAll(GONE)].map(match => {
    const word = /^\S+\s+/.exec(match[0])![0].length;
    return { from: match.index + word, to: match.index + match[0].trimEnd().length };
  });
  let masked = instruction;
  const hidden: string[] = [];
  let done = 0;
  for (const { from, to } of [...dusting, ...gone].sort((a, b) => a.from - b.from)) {
    if (from < done) continue;
    done = to;
    hidden.push(instruction.slice(from, to));
    masked = masked.slice(0, from) + '_'.repeat(to - from) + masked.slice(to);
  }
  const cooked = writtenCookStep(content, { ...step, instruction: masked }) as { pieces: Piece[]; rows?: Row[] };
  // The hidden words go back into the pieces in the order they came out.
  const pieces = cooked.pieces.map(piece => (piece.text === undefined ? piece : { ...piece, text: piece.text.replace(/_+/g, () => hidden.shift()!) }));
  return { ...cooked, pieces };
}
