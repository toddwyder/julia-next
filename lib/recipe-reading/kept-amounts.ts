// The AI sometimes leaves out a weight a line writes, such as the "(200g)" of "1 cup (200g)
// sugar". Where the reading says no such weight anywhere, the line's own words for it go back at
// the front of the note. It is applied to a reading as it comes from the AI, never to a saved one.

import { CONTAINER, NUMBER, noteAmounts, numberOf, UNIT_WORDS } from '../scale.ts';
import { unitOf } from '../units.ts';
import { isHeading, type Reading } from './shape.js';

// A note's limit in shape.js.
const MAX_NOTES = 500;

type Said = { start: number; end: number; grams: number[]; weight: boolean };

// A number, or one in words before a weight: "half a pound", "one pound", "half-kilo".
const FIGURE = String.raw`${NUMBER}|(?:half(?:\s+an?(?![\p{L}])|(?=-))|(?:a\s+)?quarter(?:\s+of)?(?:\s+an?(?![\p{L}]))?|(?<![\p{L}])(?:one|an?))(?=[\s-]+(?:pound(?!\s+cake)|ounce|kilo))`;
const AMOUNT = new RegExp(`(?<![\\p{L}\\p{N}.,])(?<!\\d\\/)(${FIGURE})(?:\\s*-?\\s*(?:-|–|to(?![\\p{L}])|or(?![\\p{L}]))\\s*(${FIGURE}))?\\s*-?\\s*(kilos?(?![\\p{L}])|${UNIT_WORDS})(?![\\p{L}]|(?<=pound)\\s+cake)\\.?`, 'giu');
// "1 - 15 ounce can" is a count and a size, not a range.
const COUNT_DASH = new RegExp(`^(\\s*\\d+\\s+[-–])(?=\\s+(?:${NUMBER})[\\s-]*(?:${UNIT_WORDS})\\s+(?:can|tin|jar|package|packet|bottle)s?(?![\\p{L}]))`, 'iu');

const figure = (words: string) => /^half/i.test(words) ? 0.5 : /quarter/i.test(words) ? 0.25 : /^(?:one|an?)$/i.test(words) ? 1 : numberOf(words);

/** Every weight and volume a text writes, each with its weight in grams. */
function saidIn(text: string): Said[] {
  // Blanked rather than cut, so that every place in the text stays where it was.
  return [...text.replace(COUNT_DASH, count => ' '.repeat(count.length)).matchAll(AMOUNT)].map(found => {
    const [all, low, high, word] = found;
    const unit = unitOf(word.replace(/^kilos?$/i, 'kg'));
    const weight = unit?.kind === 'weight';
    return { start: found.index, end: found.index + all.length, weight, grams: weight ? [low, high ?? low].map(number => figure(number) * unit!.size) : [] };
  });
}

// Between two ways of saying one amount, or the ends of one range: "1 lb/500g", "1 lb 2 oz", "120g to 140g".
const SAME_AMOUNT = /^\s*(?:[-–/|,;]|(?:or|to)(?![\p{L}]))?\s*[([]?\s*$/iu;

// What is baked or roasted in, never an ingredient: "2-lb loaf pan", "in a 900g tin", "roasting bag".
// A tin, bag or pot is one only when the line says so, as the food may come in it.
const VESSEL = String.raw`(?:pan|dish|skillet|tray|mou?ld|basin|ramekin|bowl|wok|terrine|casserole|roaster|cooker)(?:e?s)?`;
const HOLDER = String.raw`(?:tin|bag|pot)s?`;
const FOR_COOKING = String.raw`(?:loaf|cake|baking|roasting|roast|oven|freezer|bundt|springform|muffin|pie|tart|turkey|goose|chicken)`;
// A word between a size and its vessel, "2-lb loaf pan"; "30g for the pan" is butter, not the pan.
const KIND = String.raw`(?:(?!(?:for|in|into|on|to|the|an?)(?![\p{L}]))[\p{L}-]+\s+)`;
const VESSEL_AFTER = new RegExp(`^\\s*[)\\]]?[\\s-]*(?:${KIND}{0,2}${VESSEL}|${KIND}?${FOR_COOKING}\\s+${HOLDER})(?![\\p{L}-])`, 'iu');
const VESSEL_BEFORE = new RegExp(`(?<![\\p{L}])(?:${VESSEL}|${FOR_COOKING}\\s+${HOLDER})\\s*[([]\\s*(?:about\\s+)?$`, 'iu');
const INTO = new RegExp(`(?<![\\p{L}])(?:in|into|for|on)\\s+(?:a|an|the|your|one)\\s+(?:about\\s+)?$`, 'iu');
const HELD = new RegExp(`^\\s*[)\\]]?[\\s-]*${HOLDER}(?![\\p{L}])`, 'iu');

function isVessels(line: string, { start, end }: Said) {
  const [before, after] = [line.slice(0, start), line.slice(end)];
  return VESSEL_AFTER.test(after) || VESSEL_BEFORE.test(before) || INTO.test(before) && HELD.test(after);
}

/** The line's weights, two ways of saying one amount together. */
function weightsIn(line: string): Said[][] {
  const groups: Said[][] = [];
  for (const one of saidIn(line).filter(said => said.weight && !isVessels(line, said))) {
    const group = groups.at(-1);
    if (group && SAME_AMOUNT.test(line.slice(group.at(-1)!.end, one.start))) group.push(one);
    else groups.push([one]);
  }
  return groups;
}

type Ingredient = Reading['ingredients'][number];
type Read = { of: Ingredient; grams: number };

/** Every weight, in grams, that the reading of one line says, and of which food. */
function readWeights(all: Ingredient[]): Read[] {
  return all.flatMap(of => {
    const own = unitOf(of.unit);
    const written = saidIn(`${of.name}; ${of.notes ?? ''}`).flatMap(said => said.grams);
    return (of.quantity !== null && own?.kind === 'weight' ? [of.quantity * own.size, ...written] : written).map(grams => ({ of, grams }));
  });
}

// A conversion is rounded: 8 oz is 227 g, often said as 225 g, and 1 oz as 30 g.
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(b * 0.05, 2);

/**
 * The line's weights that the reading does not say. One weight it reads stands for one of the
 * line's, its own food's first, so that two foods of 100g are not both covered by one.
 */
function unread(groups: Said[][], read: Read[], owners: (Ingredient | null)[]): Said[][] {
  const sum = (all: Said[]) => all.reduce((total, said) => total + said.grams[0], 0);
  if (groups.length > 1 && read.some(one => near(one.grams, sum(groups.flat())))) return [];
  const left = new Set(read);
  const found = new Set<Said[]>();
  for (const ownOnly of [true, false]) {
    for (const [index, group] of groups.entries()) {
      if (found.has(group)) continue;
      const written = [...group.flatMap(said => said.grams), sum(group)];
      const one = [...left].find(one => (!ownOnly || one.of === owners[index]) && written.some(grams => near(one.grams, grams)));
      if (!one) continue;
      found.add(group);
      left.delete(one);
    }
  }
  return groups.filter(group => !found.has(group));
}

// What may stand in a bracket beside its amounts for the whole bracket to be worth keeping.
const BESIDE = /\b(?:about|approx|approximately|or|to|each|total|plus|and|in|ml)\b|[\s\d½¼¾⅓⅔⅛.,;:/|+~-]/gi;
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

type Span = { start: number; end: number };

/** Every place a line writes a food's name, as a whole word, one or many: "berry" or "berries". */
function placesOf({ name }: Ingredient, line: string): Span[] {
  if (!name) return [];
  const words = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const many = words.endsWith('y') ? `${words}|${words.slice(0, -1)}ies` : `${words}(?:e?s)?`;
  return [...line.matchAll(new RegExp(`(?<![\\p{L}-])(?:${many})(?![\\p{L}-])`, 'giu'))]
    .map(found => ({ start: found.index, end: found.index + found[0].length }));
}

/**
 * Of a line read as several ingredients, the one written beside the weight. Null on any doubt: a
 * name inside another's, a food not written exactly once, or two foods as near as each other.
 */
function nearest(all: Ingredient[], line: string, group: Said[]): Ingredient | null {
  if (all.length === 1) return all[0];
  const names = all.map(one => one.name.toLowerCase());
  if (names.some((name, index) => names.some((other, at) => at !== index && other.includes(name)))) return null;
  const places = all.map(one => placesOf(one, line));
  if (places.some(found => found.length !== 1)) return null;
  const [start, end] = [group[0].start, group.at(-1)!.end];
  const away = places.map(([name]) => name.end <= start ? start - name.end : name.start - end);
  const best = Math.min(...away);
  return away.filter(one => one === best).length === 1 ? all[away.indexOf(best)] : null;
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
function othersAmount(line: string, group: Said[], { quantity, unit }: Ingredient, hasEarlier: boolean): string | null {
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
  // Said a second time for one food, as in "plus 1 cup (200g) for topping", it is a second amount.
  const again = hasEarlier && said.slice(0, -1).some(one => line.slice(one.start, one.end).toLowerCase() === amount.toLowerCase());
  return same && !again ? null : amount;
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
    const owners = groups.map(group => nearest(all, line, group));
    for (const group of unread(groups, read, owners)) {
      const into = owners[groups.indexOf(group)];
      if (!into) continue;
      const back = lost.get(into) ?? { front: [], beside: [] };
      const words = wordsFor(line, group, into.notes ?? '');
      const others = othersAmount(line, group, into, owners.indexOf(into) < groups.indexOf(group));
      // Another food's weight stands beside its amount in the note; where the note lacks that, it is left out.
      if (others) {
        if (into.notes?.includes(others) && !into.notes.includes(`${others} (${words})`)) back.beside.push([others, words]);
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
