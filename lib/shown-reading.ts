// What a reading left in a row's note that belongs to its amount: the counting word ("bunch"),
// that ounces are fluid ones, and the second half of "2 lb 2 oz". For display only, so that a
// recipe already saved reads right too; nothing here is stored.

import { lostUnit } from './recipe-reading/kept-units.ts';
import { pluralizeName } from './recipe-reading/pluralize.js';
import { isHeading, type Reading } from './recipe-reading/shape.js';
import { COUNTING, mixedOpening, NOTE_BREAK, numberOf, withoutParts, SIZE_UNITS } from './scale.ts';
import { unitOf } from './units.ts';

type Ingredient = Reading['ingredients'][number];

const WORDS = Object.entries(COUNTING).flat().sort((a, b) => b.length - a.length).join('|');
const FIGURES = String.raw`(?:\d{1,3}(?:,\d{3})+|[\d./½¼¾⅓⅔⅛⅜⅝⅞]+)`;
// Where a fraction starts. A whole number before one is part of it, "1 1/2-inch", and is no count.
const FRACTION = String.raw`(?:\d+\/|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const SIZE = String.raw`(?:large|small|medium|big|generous|heaping|good|thumb-sized|\([^)]*\)|(?:\d+(?:\s+|-)(?=${FRACTION}))?${FIGURES}[\s-]?(?:inch|cm|${SIZE_UNITS})(?![\p{L}])\.?)`;
// A whole part of a note: "bunch", "1 can", "1 1/2-inch knob", "large handfuls", "(14 oz) can".
const COUNTED = new RegExp(String.raw`^(?:(${FIGURES})\s+(?!${FRACTION}))?((?:${SIZE}[\s-]+)*)(${WORDS})(\s*\([^)]*\))?$`, 'iu');

const FLUID = String.raw`(?:fluid\s*(?:ounces?|oz\.?)|fl\.?\s*oz\.?)`;
const FLUID_NOTE = new RegExp(`^(?:fluid|${FLUID})$`, 'i');
const FLUID_LINE = new RegExp(String.raw`^[^\p{L}]*${FLUID}(?![\p{L}])`, 'iu');

const partsOf = (notes: string | null) => (notes ?? '').split(new RegExp(NOTE_BREAK)).map(part => part.trim()).filter(Boolean);
const joined = (parts: string[]) => parts.join(', ') || null;

/** The first part of a note that holds a counting word for a row of `quantity`, and its pieces. */
function countedPart(parts: string[], quantity: number | null) {
  for (const [index, part] of parts.entries()) {
    const found = COUNTED.exec(part);
    // "2 lemons, 1 jar": the number is of something else. A null quantity takes any number.
    if (!found || quantity !== null && found[1] && Math.abs(numberOf(found[1]) - quantity) > 0.01) continue;
    const [, , size, word, aside = ''] = found;
    const unit = Object.entries(COUNTING).find(forms => forms.includes(word.toLowerCase()))![0];
    return { index, unit, rest: `${size.replace(/[\s-]+$/, '')}${aside}`.trim() };
  }
  return null;
}

/** "1 tarragon, bunch" is one bunch of tarragon: the word, only where the row has no unit of its own. */
export const wordOf = (row: Ingredient): string | null =>
  row.unit === null && row.quantity !== null ? countedPart(partsOf(row.notes), row.quantity)?.unit ?? null : null;

export const isCounting = (unit: string | null) => unit !== null && Object.hasOwn(COUNTING, unit);

/** "radishes" for "radish" where the recipe's own line writes it so: "2 bunches radishes". No list of foods. */
export function pluralInLine(name: string, line: string): string {
  const plural = pluralizeName(name, 2);
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim()} `;
  return words(line).includes(words(plural)) ? plural : name;
}

/** An ounce the recipe calls fluid is a volume. */
function fluid(row: Ingredient, line: string): Ingredient {
  const parts = partsOf(row.notes);
  if (!/^(?:ounces?|oz\.?)$/i.test(row.unit ?? '') || !FLUID_LINE.test(line) && !parts.some(part => FLUID_NOTE.test(part))) return row;
  return { ...row, unit: 'fluid ounce', notes: joined(parts.filter(part => !FLUID_NOTE.test(part))) };
}

/** "2 lb 2 oz/1kg" read as 2 pounds, with "2 oz/1kg" in the note: the ounces belong to the amount. */
function mixed(row: Ingredient, line: string): Ingredient {
  const whole = mixedOpening(line);
  const [first, second] = whole?.parts ?? [];
  if (!whole || !second || row.quantity === null || Math.abs(row.quantity - first.number) > 0.001
    || unitOf(row.unit) !== unitOf(first.measure)) return row;
  // What is left of the second part, where the note still has it.
  const notes = withoutParts(row.notes?.replace(/^\s*[\d./½¼¾⅓⅔]+\s*[\p{L}.]+\s*\/\s*/u, '') ?? '', whole);
  return notes === row.notes ? row : { ...row, quantity: whole.quantity, notes };
}

// One amount in the words it is compared by: "¼ cup + 2 Tbsp" is "¼ cup + 2 tablespoons".
const spelled = (amount: string) => amount.toLowerCase().replace(/\btbsps?\b\.?/g, 'tablespoon').replace(/\btsps?\b\.?/g, 'teaspoon').replace(/(cup|spoon)s\b/g, '$1').trim();

/**
 * A note as it stands beside its amount: without the counting word the amount now says (`word`),
 * and without what only says the amount again, "generous pinch", "one large". The note is taken
 * as already scaled, so that its own figures grow as they did with the word still in it. `beside`
 * is what the row beside it says.
 */
export function tidyNotes(notes: string, unit: string | null, quantity: number, word: boolean, beside?: string): string | null {
  let parts = partsOf(notes);
  if (word) {
    const counted = countedPart(parts, null);
    if (counted) parts = parts.with(counted.index, counted.rest).filter(Boolean);
  }
  const measure = unit && unitOf(unit);
  const again = unit && new RegExp(`^(?:(large|small|good|big|generous|heaping)\\s+)?(?:${unit}|${(COUNTING as Record<string, string>)[unit] ?? `${unit}s`})$`, 'i');
  parts = parts.flatMap(part => {
    if (beside && spelled(part) === spelled(beside)) return [];
    const said = again ? again.exec(part) : null;
    if (said) return said[1] ? [said[1]] : [];
    const one = /^\(?one(?:\s+(large|medium|small|big|recipe))?\)?$/i.exec(part);
    if (one) return one[1] && one[1].toLowerCase() !== 'recipe' ? [one[1]] : [];
    const amount = measure ? /^([\d½¼¾⅓⅔][\d.,/\s½¼¾⅓⅔]*?)\s*([\p{L}.]+)$/u.exec(part) : null;
    const same = amount && unitOf(amount[2]);
    return same && measure && same.kind === measure.kind && same.size === measure.size && Math.abs(numberOf(amount![1]) - quantity) < 0.001 ? [] : [part];
  });
  const tidied = joined(parts);
  // Nothing to take out leaves the note exactly as it was written.
  return joined(partsOf(notes)) === tidied ? notes : tidied;
}

// Parts of a plant that a recipe counts: "6 leaves sage" is six sage leaves.
export const PARTS = { leaf: 'leaves', sprig: 'sprigs', clove: 'cloves', stalk: 'stalks', stick: 'sticks', rib: 'ribs' };

/** A count whose note is only the part counted goes to that part: "sage leaf", never "sages". */
function counted(row: Ingredient, line: string | undefined): Ingredient {
  if (row.unit !== null || row.quantity === null) return row;
  const parts = partsOf(row.notes);
  const at = parts.findIndex(part => Object.entries(PARTS).some(forms => forms.includes(part.toLowerCase())));
  if (at < 0) return row;
  const [part, many] = Object.entries(PARTS).find(forms => forms.includes(parts[at].toLowerCase()))!;
  const either = new RegExp(`(?<![\\p{L}])(?:${part}|${many})(?![\\p{L}])`, 'iu');
  // "1 cabbage, leaves" counts cabbages: the part stands before the line's first comma.
  if (either.test(row.name) || line !== undefined && !either.test(line.replace(/\([^)]*\)/g, ' ').split(/[,;]/)[0])) return row;
  return { ...row, name: `${row.name} ${part}`, notes: joined(parts.toSpliced(at, 1)) };
}

// Sizes before a word, "14 oz / 400 g" among them.
const SIZES = String.raw`(?:${SIZE}(?:\s*\/\s*|[\s-]+))*`;
// "2 (12-oz) bags", "a bunch of": a line that opens with its count, an optional size and a counting word.
// "1 14-oz. package" is one package: only a fraction joins the whole number before it.
const NUMBERED = String.raw`(?:(?:\d+\s+(?=${FRACTION}))?${FIGURES})`;
const OPENS = new RegExp(String.raw`^[^\p{L}\d½¼¾⅓⅔⅛⅜⅝⅞]*(one|two|three|four|five|six|a|an|${NUMBERED})\s*(?:[x×]\s*)?${SIZES}(${WORDS})(?![\p{L}-]|\s+sized?(?![\p{L}]))`, 'iu');
// "10-ounce packages or 16-ounce bags": two sizes of pack, and each needs its word.
const NEEDED = new RegExp(String.raw`(?<![\p{L}])or\s[^,;]*(?<![\p{L}-])(?:${WORDS})(?![\p{L}-])`, 'iu');
const SPELLED = ['a', 'one', 'two', 'three', 'four', 'five', 'six'];
// "one 14 ounce/396 gram": the count before a size says the amount again.
const SPELLED_SIZE = /(?<![\p{L}])(?:one|two|three|four|five|six)\s+(?=\d)/iu;

/**
 * "1 bunch kale" read with no unit: the word the line opens with is this row's, wherever the note
 * left it. It becomes a part of the note by itself, where `wordOf` finds it, and leaves the others
 * with the "one", "in" or "per" before it. A range, and a note that needs the word, stay as they are.
 */
function opened(row: Ingredient, line: string, alone: boolean): Ingredient {
  const found = row.unit === null && row.quantity !== null && alone && !NEEDED.test(row.notes ?? '') ? OPENS.exec(line) : null;
  if (!found) return row;
  const [, count, word] = found;
  const number = /^an?$/i.test(count) ? 1 : SPELLED.includes(count.toLowerCase()) ? SPELLED.indexOf(count.toLowerCase()) : numberOf(count);
  const [one, many] = Object.entries(COUNTING).find(forms => forms.includes(word.toLowerCase()))!;
  const either = String.raw`(?<![\p{L}])(?:${many}|${one})(?![\p{L}-])`;
  if (Math.abs(number - row.quantity!) > 0.01 || new RegExp(either, 'iu').test(row.name)) return row;
  const said = new RegExp(String.raw`(?:(?<![\p{L}\d./-])(?:(?:(?:half|[½¼¾])\s+(?:of\s+)?)?an?|one|two|three|four|five|six|in|\d+(?!\s+${FRACTION}))(?:\s*[x×]\s*|\s+))?(${SIZES})(?:(?<![\p{L}])(?:per|each|an?)\s+)?${either}(?:\s+of(?=\s+\p{L}))?`, 'iu');
  const parts = partsOf(row.notes);
  const at = parts.findIndex(part => new RegExp(either, 'iu').test(part));
  const rest = at < 0 ? parts : parts.with(at, parts[at].replace(said, '$1').replace(/\s{2,}/g, ' ').replace(/[\s-]+$/, '').replace(SPELLED_SIZE, '').trim()).filter(Boolean);
  return { ...row, notes: joined([one, ...rest]) };
}

/**
 * A recipe already saved without its unit: put back where the line opens with it and the note
 * says the same amount, "hot, 1.2 litres/2 pints".
 */
function unitBack(row: Ingredient, line: string, alone: boolean): Ingredient {
  const unit = alone ? lostUnit(row, line) : null;
  if (!unit) return row;
  const noted = partsOf(row.notes).some(part => lostUnit(row, part) === unit);
  return noted ? { ...row, unit } : row;
}

/**
 * `reading` with each unit its saving lost put back, so that everything after reads it as it would a
 * unit that was stored.
 */
export function withUnits(reading: Reading, text?: string): Reading {
  if (text === undefined) return reading;
  const lines = text.split('\n');
  return {
    ...reading,
    ingredients: reading.ingredients.map(row => isHeading(row) ? row
      : unitBack(row, lines[row.line] ?? '', reading.ingredients.filter(one => one.line === row.line).length === 1)),
  };
}

/**
 * `reading` with its amounts as they were meant: fluid ounces, both halves of "2 lb 2 oz", the
 * part a count is of and a unit it lost.
 * `text` is the ingredient lines it is of, where they are at hand.
 */
export function shownReading(reading: Reading, text?: string): Reading {
  const lines = text?.split('\n');
  return {
    ...reading,
    ingredients: withUnits(reading, text).ingredients.map(row => {
      if (isHeading(row)) return row;
      const line = lines?.[row.line];
      const alone = reading.ingredients.filter(one => one.line === row.line).length === 1;
      return counted(opened(fluid(mixed(row, line ?? ''), line ?? ''), line ?? '', alone), line);
    }),
  };
}
