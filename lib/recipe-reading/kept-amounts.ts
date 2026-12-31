// The AI sometimes leaves out a weight a line writes, such as the "(200g)" of "1 cup (200g)
// sugar". Where the reading says no such weight anywhere, the line's own words for it go back at
// the front of the note. It is applied to a reading as it comes from the AI, never to a saved one.

import { CONTAINER, NUMBER, noteAmounts, numberOf, UNIT_WORDS } from '../scale.ts';
import { unitOf } from '../units.ts';
import { isHeading, type Reading } from './shape.js';

// A note's limit in shape.js.
const MAX_NOTES = 500;

type Said = { start: number; end: number; grams: number[]; weight: boolean };

const AMOUNT = new RegExp(`(?<![\\p{L}\\p{N}.,])(?<!\\d\\/)(${NUMBER})(?:\\s*-?\\s*(?:-|–|to(?![\\p{L}])|or(?![\\p{L}]))\\s*(${NUMBER}))?\\s*-?\\s*(${UNIT_WORDS})(?![\\p{L}])\\.?`, 'giu');

/** Every weight and volume a text writes, each with its weight in grams. */
function saidIn(text: string): Said[] {
  return [...text.matchAll(AMOUNT)].map(found => {
    const [all, low, high, word] = found;
    const unit = unitOf(word);
    const weight = unit?.kind === 'weight';
    return { start: found.index, end: found.index + all.length, weight, grams: weight ? [low, high ?? low].map(number => numberOf(number) * unit!.size) : [] };
  });
}

// Between two ways of saying one amount: "1 lb/500g", "1 kg | 2 lb", "1 lb 2 oz".
const SAME_AMOUNT = /^\s*(?:[/|,;]|or(?![\p{L}]))?\s*[([]?\s*$/iu;

/** The line's weights, two ways of saying one amount together. */
function weightsIn(line: string): Said[][] {
  const groups: Said[][] = [];
  for (const one of saidIn(line).filter(said => said.weight)) {
    const group = groups.at(-1);
    if (group && SAME_AMOUNT.test(line.slice(group.at(-1)!.end, one.start))) group.push(one);
    else groups.push([one]);
  }
  return groups;
}

const inWords = (text: string) => text
  .replace(/\b(?:half (?:a|an)|a half)[\s-]+|\bhalf-(?=pound|kilo)/gi, '1/2 ')
  .replace(/\b(?:a )?quarter(?: of)?(?: a| an)?[\s-]+(?=pound|kilo)/gi, '1/4 ')
  .replace(/\b(?:a|an|one)[\s-]+(?=pound|ounce|kilo)/gi, '1 ')
  .replace(/\bkilos?\b/gi, 'kg');

type Ingredient = Reading['ingredients'][number];

/** Every weight, in grams, that the reading of one line says, in whatever words. */
function readWeights(all: Ingredient[]): number[] {
  return all.flatMap(({ quantity, unit, name, notes }) => {
    const own = unitOf(unit);
    const written = saidIn(inWords(`${name}; ${notes ?? ''}`)).flatMap(said => said.grams);
    return quantity !== null && own?.kind === 'weight' ? [quantity * own.size, ...written] : written;
  });
}

// A conversion is rounded: 8 oz is 227 g, and often said as 225 g.
const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.05;

/** Whether the reading says this weight, or the sum of the line's weights that it is part of. */
function isRead(group: Said[], all: Said[][], read: number[]) {
  const total = all.flat().reduce((sum, said) => sum + said.grams[0], 0);
  const together = group.reduce((sum, said) => sum + said.grams[0], 0);
  return read.some(grams => [...group.flatMap(said => said.grams), together, total].some(written => near(grams, written)));
}

// What may stand in a bracket beside its amounts for the whole bracket to be worth keeping.
const BESIDE = /\b(?:about|approx|approximately|or|each|total|plus|and|in|ml)\b|[\s\d½¼¾⅓⅔⅛.,;:/|+~-]/gi;
const BRACKET = /[([]([^()[\]]*)[)\]]/g;
const BEFORE = /(?:(?:\b(?:about|approx\.?|plus)|\+)\s*)+$/i;
const AFTER = /^\s*(?:each|apiece|total)(?![\p{L}])/iu;

/**
 * The recipe's own words for a lost weight. "(400g) tin" is the size of one tin and keeps the word,
 * so that it is not doubled with the servings. Otherwise its bracket when that holds only amounts,
 * else its phrase.
 */
function wordsFor(line: string, group: Said[], notes: string) {
  const [start, end] = [group[0].start, group.at(-1)!.end];
  const container = /^\s*[)\]]?\s*(\p{L}+)/u.exec(line.slice(end))?.[1];
  if (container && (CONTAINER.test(container) || /^packs?$/i.test(container))) return `${line.slice(start, end)} ${container}`;
  for (const bracket of line.matchAll(BRACKET)) {
    const inside = bracket[1];
    if (start <= bracket.index || end > bracket.index + bracket[0].length) continue;
    const said = saidIn(inside);
    const left = said.reduceRight((text, one) => text.slice(0, one.start) + text.slice(one.end), inside).replace(BESIDE, '');
    const repeats = said.some(one => notes.includes(inside.slice(one.start, one.end)));
    if (!left && !repeats) return inside.trim();
  }
  const before = BEFORE.exec(line.slice(0, start))?.[0] ?? '';
  const after = AFTER.exec(line.slice(end))?.[0] ?? '';
  return `${before}${line.slice(start, end)}${after}`.trim();
}

/** Of a line read as several ingredients, the one whose name is written nearest the weight. */
function nearest(all: Ingredient[], line: string, at: number): Ingredient {
  const words = line.toLowerCase();
  const away = ({ name }: Ingredient) => {
    const found = name ? words.indexOf(name.toLowerCase()) : -1;
    return found < 0 ? Infinity : Math.abs(found - at);
  };
  return all.reduce((best, one) => away(one) < away(best) ? one : best);
}

// "2 (3 pound)" or "2 x 200g": a weight straight after the count is the size of each.
const AFTER_COUNT = new RegExp(`^[^\\p{L}\\p{N}(]*(?:${NUMBER})\\s*(?:x\\s*)?\\(?\\s*$`, 'iu');

/** Whether the size of each of several things would be doubled as if it were their total. */
function wouldTotal(line: string, group: Said[], words: string, { quantity, unit, name }: Ingredient) {
  return quantity !== null && quantity >= 2 && AFTER_COUNT.test(line.slice(0, group[0].start))
    && noteAmounts(words, 2, 'written', { quantity, unit, name }) !== words;
}

/**
 * For "1 tablespoon (15g) milk" after the line's own words: the amount before the bracket, when it
 * is not the ingredient's own, so that the weight is another food's. Otherwise null.
 */
function othersAmount(line: string, group: Said[], { quantity, unit }: Ingredient): string | null {
  const open = /\s*[([]\s*$/.exec(line.slice(0, group[0].start));
  if (!open) return null;
  const said = saidIn(line.slice(0, open.index));
  const last = said.at(-1);
  if (!last || last.end !== open.index) return null;
  const amount = line.slice(last.start, last.end);
  // "2 cups + 2 tablespoons (266g)" opens the line: nothing but amounts stands before the bracket.
  const before = said.reduceRight((text, one) => text.slice(0, one.start) + text.slice(one.end), line.slice(0, open.index));
  if (!/\p{L}/u.test(before.replace(/\b(?:plus|and|about)\b/gi, ''))) return null;
  const written = new RegExp(`(${NUMBER})\\s*-?\\s*(\\p{L}.*?)\\.?$`, 'u').exec(amount);
  const own = unitOf(unit);
  const same = own && quantity !== null && written && unitOf(written[2])?.size === own.size && numberOf(written[1]) === quantity;
  return same ? null : amount;
}

/** `reading` of `ingredientsText` with every weight it lost back in a note, and how many there were. */
export function keptWeights(reading: Reading, ingredientsText: string): { reading: Reading; weightsPutBack: number } {
  const notes = new Map<string, string>();
  let weightsPutBack = 0;
  ingredientsText.split('\n').forEach((line, index) => {
    const all = reading.ingredients.filter(one => one.line === index && !isHeading(one));
    if (!all.length) return;
    const groups = weightsIn(line);
    const read = readWeights(all);
    const lost = new Map<Ingredient, { front: string[]; beside: [amount: string, words: string][] }>();
    for (const group of groups.filter(one => !isRead(one, groups, read))) {
      const into = nearest(all, line, group[0].start);
      const back = lost.get(into) ?? { front: [], beside: [] };
      const words = wordsFor(line, group, into.notes ?? '');
      const others = othersAmount(line, group, into);
      // Another food's weight stands beside its amount in the note; where the note lacks that, it is left out.
      if (others) {
        if (into.notes?.includes(others)) back.beside.push([others, words]);
      } else if (!wouldTotal(line, group, words, into)) back.front.push(words);
      lost.set(into, back);
    }
    for (const [ingredient, { front, beside }] of lost) {
      if (!front.length && !beside.length) continue;
      const kept = beside.reduce((note, [amount, words]) => note.replace(amount, `${amount} (${words})`), ingredient.notes ?? '');
      // "400g tin" says the "tin" of the note again.
      const again = (part: string) => front.some(said => said.toLowerCase().endsWith(` ${part.toLowerCase()}`));
      const note = [...front, ...kept.split(', ').filter(part => part && !again(part))].join(', ');
      // A longer note would cost the whole reading, so this one stays as read.
      if (note.length > MAX_NOTES) continue;
      notes.set(ingredient.id, note);
      weightsPutBack += front.length + beside.length;
    }
  });
  return {
    reading: { ...reading, ingredients: reading.ingredients.map(one => notes.has(one.id) ? { ...one, notes: notes.get(one.id)! } : one) },
    weightsPutBack,
  };
}
