// The AI sometimes reads a line's amount and leaves its unit in the note, so that
// "1.2 litres/2 pints stock" shows as "1.2 stocks". The unit the line opens with goes back.

import { CONTAINER, NUMBER, numberOf, UNIT_WORDS } from '../scale.ts';
import { unitOf } from '../units.ts';
import { isHeading, type Reading } from './shape.js';

type Ingredient = Reading['ingredients'][number];

// Only the amount a line opens with, so that it is the amount of the line's own food.
const OPENING = new RegExp(`^[^\\p{L}\\p{N}½¼¾⅓⅔⅛⅜⅝⅞]*(?:(?:about|approx\\.?)\\s+)?(\\d+\\s+and\\s+\\d+\\/\\d+|${NUMBER})\\s*(${UNIT_WORDS})(?![\\p{L}-])\\.?\\s*(\\p{L}*)`, 'iu');

// More of the amount, or the other end of a range: "1 cup plus 2 tbsp", "1 cup to 2 cups". One
// unit would say half of it.
const GOES_ON = new RegExp(`^\\.?\\s*(?:(?:[+&]|plus(?!\\p{L}))|(?:(?:and|or|to|-|–)\\s*)?(?:${NUMBER})\\s*(?:${UNIT_WORDS})(?!\\p{L}))`, 'iu');

// A name the unit went into instead, "litres vegetable stock", already says it.
const NAMED = new RegExp(`^\\s*(?:${UNIT_WORDS})(?!\\p{L})`, 'iu');

/** The short word a reading uses for a unit, however the line wrote it. */
const SHORT: [words: RegExp, unit: string][] = [
  [/^(?:ml|mls|millilit)/i, 'ml'], [/^(?:l|lit(?:er|re)s?)$/i, 'l'], [/^(?:kg|kilo)/i, 'kg'], [/^(?:g|grams?)$/i, 'g'],
  [/^(?:tsps?|teaspoons?)$/i, 'teaspoon'], [/^(?:tbsps?|tbs|tbls?|tablespoons?)$/i, 'tablespoon'], [/^(?:cups?|c)$/i, 'cup'],
  [/^(?:ounces?|oz)$/i, 'ounce'], [/^(?:pounds?|lbs?)$/i, 'pound'], [/^(?:pints?|pts?)$/i, 'pint'], [/^(?:quarts?|qt)$/i, 'quart'],
  [/^gallons?$/i, 'gallon'], [/^(?:fl|fluid)/i, 'fluid ounce'],
];

/**
 * The unit `row` lost: its line opens with the row's own number and a volume or a weight.
 * Null where the row has a unit, or the amount is the size of a tin or a bottle.
 */
export function lostUnit({ quantity, unit, name }: Ingredient, line: string): string | null {
  if (quantity === null || unit || NAMED.test(name)) return null;
  const found = OPENING.exec(line);
  const [, number, word, next] = found ?? [];
  if (!found || GOES_ON.test(line.slice(found[0].length - next.length)) || !unitOf(word) || CONTAINER.test(next) || Math.abs(numberOf(number.replace(/\s+and\s+/i, ' ')) - quantity) > 0.001) return null;
  return SHORT.find(([words]) => words.test(word.replaceAll('.', '')))?.[1] ?? null;
}

/** `reading` of `ingredientsText` with every unit it lost back on its amount, and how many there were. */
export function keptUnits(reading: Reading, ingredientsText: string): { reading: Reading; unitsPutBack: number } {
  const lines = ingredientsText.split('\n');
  let unitsPutBack = 0;
  const ingredients = reading.ingredients.map(row => {
    // A line read as several foods does not say whose amount it opens with.
    const alone = !isHeading(row) && reading.ingredients.filter(one => one.line === row.line).length === 1;
    const unit = alone ? lostUnit(row, lines[row.line] ?? '') : null;
    if (!unit) return row;
    unitsPutBack += 1;
    return { ...row, unit };
  });
  return { reading: { ...reading, ingredients }, unitsPutBack };
}
