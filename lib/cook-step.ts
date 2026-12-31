// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts. No amount stands on what is not
// there, "no molasses left". Nor does the whole amount stand on what is left over, "the remaining
// molasses"; a share of it the reading worked out stays.

import { writtenCookStep } from './recipe-display.js';
import type { Reading } from './recipe-reading/shape.js';
import { namedIngredients } from './step-amounts.js';
import { claim, mentions } from './step-links.ts';

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// Up to three words after "no", "without" or "remaining", up to the first word that ends the thing
// named, or says what is being done: "without over-mixing". "without" may have an article first.
const GONE = /\b((?:(?:no|remaining)\s+|without\s+(?:(?:the|a|an)\s+)?))(?:(?!(?:the|a|an|and|or|in|on|of|to|from|then|until|left)\b|[\p{L}-]*ing\b)[\p{L}-]+[^\S\n]*){1,3}/giu;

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
  let masked = instruction;
  const hidden: string[] = [];
  for (const { from, to } of dusting) {
    hidden.push(instruction.slice(from, to));
    masked = masked.slice(0, from) + '_'.repeat(to - from) + masked.slice(to);
  }
  const cooked = writtenCookStep(content, { ...step, instruction: masked }) as { pieces: Piece[]; rows?: Row[] };
  // The hidden words go back into the pieces in the order they came out.
  const placed = cooked.pieces.map(piece => (piece.text === undefined ? piece : { ...piece, text: piece.text.replace(/_+/g, () => hidden.shift()!) }));
  // An amount placed on what is said to be absent is taken away, and not given to a later mention.
  const gone = [...instruction.matchAll(GONE)]
    // "without the butter burning" is about what happens to the butter, which is there.
    .filter(match => !(/^without/i.test(match[1]) && /^[\p{L}-]*ing\b/u.test(instruction.slice(match.index + match[0].length))))
    .map(match => ({
    from: match.index + match[1].length, to: match.index + match[0].trimEnd().length, left: /^remaining/i.test(match[1]),
  }));
  const named = namedIngredients(cooked.rows ?? []);
  const uses = content.reading?.steps.find(({ line }) => `written-${line}` === step.id)?.uses ?? [];
  /** Whether the amount is all of the ingredient, and no share of it worked out for this step. */
  const whole = (piece: Piece) => {
    const id = named.find((item: { key: string; amount?: string }) => item.key === piece.key && item.amount === piece.amount)?.id;
    return (uses.find(use => use.ingredientId === id)?.share ?? 1) >= 1;
  };
  // Where each piece of text stands in the step: an amount before a name may have taken the place of "the".
  let read = 0;
  const spans = placed.map(piece => {
    if (piece.text === undefined) return null;
    const from = instruction.indexOf(piece.text, read);
    read = from + piece.text.length;
    return { from, to: read };
  });
  const dropped = placed.map((piece, i) => {
    if (piece.text !== undefined) return false;
    // After the name it sits at the name's end, and before the name at its start.
    const at = piece.after ? spans[i - 1]?.to : spans[i + 1]?.from;
    return at !== undefined && gone.some(({ from, to, left }) => (piece.after ? at > from && at <= to : at >= from && at < to) && (!left || whole(piece)));
  });
  const pieces = placed.flatMap((piece, i) => {
    if (dropped[i]) return [];
    // A "the" that the amount had taken the place of goes back with it gone.
    if (!dropped[i - 1] || placed[i - 1].after || !spans[i - 2] || !spans[i]) return [piece];
    return [{ ...piece, text: instruction.slice(spans[i - 2]!.to, spans[i]!.from) + piece.text }];
  });
  return { ...cooked, pieces };
}
