// Scaling a recipe to another number of servings, and saying it in metric or
// imperial units, for display only: nothing here is ever stored. At the original
// size (factor 1) and as written, every text comes back as written.
//
// US customary kitchen measures, from NIST Handbook 44, Appendix C, "General
// Tables of Units of Measurement", units of liquid measure and cooking
// equivalents (https://www.nist.gov/pml/owm/publications/nist-handbooks):
// 3 tsp = 1 Tbsp, 16 Tbsp = 1 cup (so 4 Tbsp = ¼ cup), 2 cups = 1 pint,
// 2 pints = 1 quart, and 16 oz = 1 lb (avoirdupois weight).
//
// The owner's rules: cups stay cups at any size, so nothing steps up to pints,
// quarts or gallons; and an amount no single measure holds is said in two.

import { aboutGrams, gramsPerCup } from './ingredient-weights.ts';
import { pluralizeName } from './recipe-reading/pluralize.js';
import { divisionStart, grows, mentions, mentionValue, SPOKEN, summingIndices, type Context, type Mention, FILLED, SIZED_ONES } from './second-amounts.ts';
import { OUNCE_G, TEASPOON_ML, unitOf, type System, type Unit } from './units.ts';

type Measure = 'teaspoon' | 'tablespoon' | 'cup' | 'pint' | 'quart' | 'ounce' | 'pound';
type Amount = { value: number; unit: string; text: string };

// Every spelling read as a kitchen measure. Any other unit is only counted.
const SPELLINGS: Record<Measure, string[]> = {
  teaspoon: ['teaspoon', 'teaspoons', 'tsp', 'tsps'],
  tablespoon: ['tablespoon', 'tablespoons', 'tbsp', 'tbsps', 'tbs', 'tbl', 'tbls'],
  cup: ['cup', 'cups', 'c'],
  pint: ['pint', 'pints', 'pt', 'pts'],
  quart: ['quart', 'quarts', 'qt'],
  ounce: ['ounce', 'ounces', 'oz'],
  pound: ['pound', 'pounds', 'lb', 'lbs'],
};
const MEASURES = new Map(Object.entries(SPELLINGS).flatMap(([measure, words]) => words.map(word => [word, measure as Measure])));

// How each measure is written, in words and in short.
const WRITTEN: Record<Measure, { words: [string, string]; short: [string, string] }> = {
  teaspoon: { words: ['teaspoon', 'teaspoons'], short: ['tsp', 'tsp'] },
  tablespoon: { words: ['tablespoon', 'tablespoons'], short: ['Tbsp', 'Tbsp'] },
  cup: { words: ['cup', 'cups'], short: ['cup', 'cups'] },
  pint: { words: ['pint', 'pints'], short: ['pint', 'pints'] },
  quart: { words: ['quart', 'quarts'], short: ['quart', 'quarts'] },
  ounce: { words: ['ounce', 'ounces'], short: ['oz', 'oz'] },
  pound: { words: ['pound', 'pounds'], short: ['lb', 'lb'] },
};
const SHORT = /^(?:tsps?|tbsps?|tbs|tbls|tbl|c|pts?|qt|oz|lbs?)$/i;

/** Words that say what a bare number counts, "2 bunches", and that a reading may leave in the note. */
export const COUNTING = { bunch: 'bunches', handful: 'handfuls', knob: 'knobs', chunk: 'chunks', thumb: 'thumbs', pinch: 'pinches', dash: 'dashes', jar: 'jars', tin: 'tins', can: 'cans', pack: 'packs', packet: 'packets', package: 'packages', bottle: 'bottles', block: 'blocks', bag: 'bags', loaf: 'loaves', head: 'heads', bulb: 'bulbs', sheet: 'sheets' };

// Words that count pieces of a thing, and so agree with the number.
const PIECES = new Map(Object.entries({ ...COUNTING, leaf: 'leaves', clove: 'cloves', piece: 'pieces', slice: 'slices', stick: 'sticks', sprig: 'sprigs', rib: 'ribs', stalk: 'stalks', gram: 'grams', gallon: 'gallons', 'fluid ounce': 'fluid ounces' }));
const PIECE = new Map([...PIECES].flatMap(([one, many]) => [[one, one], [many, one]]));

const EPSILON = 1e-9;
const EIGHTHS = [0, 1 / 8, 1 / 4, 1 / 2, 3 / 4, 1];
const CUP_PARTS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
const HALVES = [0, 1 / 2, 1];
// Where less than the recipe is made, halves would round a half back up to what it was.
const QUARTERS = [0, 1 / 4, 1 / 2, 3 / 4, 1];

// Less than the smallest spoon there is.
const PINCH = 'a pinch of';

// In a line or a note, the "of" goes where the words go on with their own, or stop.
const pinchSaid = (text: string) => text.replace(/(a pinch) of(?=\s+(?:of|each|plus|and|or)(?![\p{L}])|\s*(?:[,;:)\]+/]|\.?\s*$))/giu, '$1');

/** The nearest measurable amount, never nothing unless there was nothing; halfway between two goes up. */
function nearest(number: number, parts: number[]): number {
  if (number === 0) return 0;
  const whole = Math.floor(number + EPSILON);
  const rest = number - whole;
  let best = parts[0];
  for (const part of parts) if (Math.abs(part - rest) <= Math.abs(best - rest) + EPSILON) best = part;
  return whole + best || parts[1];
}

const isHalfStep = (number: number) => Math.abs(number * 2 - Math.round(number * 2)) < 1e-6 && number > EPSILON;

const GLYPHS: [number, string][] = [[1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾']];
const glyphFor = (number: number) => GLYPHS.find(([part]) => Math.abs(number - Math.floor(number + EPSILON) - part) < 1e-6)?.[1] ?? '';

function numberText(number: number): string {
  const whole = Math.floor(number + EPSILON);
  const glyph = glyphFor(number);
  return `${whole || !glyph ? whole.toLocaleString('en') : ''}${glyph}`;
}

/** A number of servings as it is, not rounded to a measure: "¾", "1½". */
export function servingsText(number: number): string {
  const exact = number - Math.floor(number + EPSILON) < 1e-6 || glyphFor(number) !== '';
  return exact ? numberText(number) : number.toLocaleString('en', { maximumFractionDigits: 2 });
}

function written(value: number, measure: Measure, short: boolean): Amount {
  const unit = WRITTEN[measure][short ? 'short' : 'words'][value > 1 + EPSILON || value === 0 ? 1 : 0];
  return { value, unit, text: `${numberText(value)} ${unit}` };
}

const both = (first: Amount, second: Amount): Amount => ({ ...first, text: `${first.text} + ${second.text}` });

/**
 * A volume, from teaspoons, in one or two measures: the nearest there is, a tie
 * going up. Among equals the largest measures come first: cups, then tablespoons
 * (whole or half), then teaspoons, and what follows the first is less than the
 * next size up. From a cup up, cups always lead.
 */
function volume(total: number, short: boolean): Amount {
  if (total > 0 && total < 1 / 8 - EPSILON) return { value: total, unit: 'pinch', text: PINCH };
  if (total < 3 - 1 / 16) {
    const spoons = nearest(total, EIGHTHS);
    return written(spoons, 'teaspoon', short);
  }
  type Said = { teaspoons: number; amount: () => Amount };
  // Every cup measure within a cup of the amount, the largest first.
  const near48 = Math.floor(total / 48);
  const cupValues = [near48 + 1, near48, near48 - 1].flatMap(whole => CUP_PARTS.slice(0, -1).reverse().map(part => whole + part))
    .filter(value => value >= 1 / 4 - EPSILON);
  // Teaspoons left over after a tablespoon measure: less than the half tablespoon that would take them.
  const small = [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 9 / 8, 5 / 4];
  const said: Said[] = [];
  for (const cup of cupValues) said.push({ teaspoons: cup * 48, amount: () => written(cup, 'cup', short) });
  for (const cup of cupValues) {
    for (let spoons = 3.5; spoons >= 0.5; spoons -= 0.5)
      said.push({ teaspoons: cup * 48 + spoons * 3, amount: () => both(written(cup, 'cup', short), written(spoons, 'tablespoon', short)) });
    for (const spoons of small)
      said.push({ teaspoons: cup * 48 + spoons, amount: () => both(written(cup, 'cup', short), written(spoons, 'teaspoon', short)) });
  }
  const halves = Math.floor((total / 3) * 2 + EPSILON) / 2;
  for (const spoons of total < 48 ? [halves + 0.5, halves, halves - 0.5].filter(value => value >= 1) : []) {
    said.push({ teaspoons: spoons * 3, amount: () => written(spoons, 'tablespoon', short) });
    for (const rest of small) said.push({ teaspoons: spoons * 3 + rest, amount: () => both(written(spoons, 'tablespoon', short), written(rest, 'teaspoon', short)) });
  }
  const off = (one: Said) => Math.abs(one.teaspoons - total);
  const least = Math.min(...said.map(off)) + EPSILON;
  const closest = said.filter(one => off(one) <= least);
  const up = Math.max(...closest.map(one => one.teaspoons));
  return closest.find(one => one.teaspoons > up - EPSILON)!.amount();
}

/** Sixteen ounces and more are said in pounds and ounces: "1 lb 4 oz". */
function weight(ounces: number, short: boolean): Amount {
  const rounded = nearest(ounces, ounces < 1 ? QUARTERS : HALVES);
  if (rounded < 16) return written(rounded, 'ounce', short);
  const pounds = Math.floor(rounded / 16 + EPSILON);
  const rest = rounded - pounds * 16;
  const whole = written(pounds, 'pound', short);
  return rest ? { ...whole, text: `${numberText(pounds)} lb ${numberText(rest)} oz` } : whole;
}

const SPOONS: Partial<Record<Measure, number>> = { teaspoon: 1, tablespoon: 3, cup: 48, pint: 96, quart: 192 };

function converted(value: number, measure: Measure, short: boolean): Amount {
  if (value === 0) return written(0, measure, short);
  // Far past anything a kitchen measures, the exact whole number is all there is to say.
  if (value >= 10_000) return written(Math.round(value), measure, short);
  if (measure === 'ounce') return weight(value, short);
  if (measure === 'pound') return weight(value * 16, short);
  // A recipe written in pints or quarts keeps its measure while it can.
  if ((measure === 'pint' || measure === 'quart') && isHalfStep(value)) return written(value, measure, short);
  return volume(value * SPOONS[measure]!, short);
}

const measureOf = (unit: string) => MEASURES.get(unit.toLowerCase().replace(/\.$/, ''));

// "C" and "c" are cups or Celsius.
const maybeCelsius = (unit: string) => unit === 'c' || unit === 'C';

// Under an ounce, ounces and their halves cannot say a weight closely enough.
const SMALLEST_IMPERIAL_G = OUNCE_G;

/** `value` of `unit` said in `system`, or null where it is not converted. */
function inSystem(value: number, unit: string, system: System): Amount | null {
  const from = unitOf(unit);
  if (system === 'written' || !from) return null;
  const base = value * from.size;
  if (system === 'metric') {
    // Exact whole grams and millilitres; something never becomes nothing.
    const whole = value === 0 ? 0 : Math.max(1, Math.round(base));
    const to = from.kind === 'volume' ? 'ml' : 'g';
    return { value: whole, unit: to, text: `${whole.toLocaleString('en')} ${to}` };
  }
  if (from.of === 'us' || value === 0) return null;
  const short = !/^(?:gram|kilogram|millilit|lit)/i.test(unit);
  if (from.kind === 'volume') return converted(base / TEASPOON_ML, 'teaspoon', short);
  return base < SMALLEST_IMPERIAL_G ? null : converted(base / OUNCE_G, 'ounce', short);
}

/** Whether `quantity` of `unit` is said differently in `system`. */
export const converts = (quantity: number, unit: string | null, system: System) => inSystem(quantity, unit ?? '', system) !== null;

/** Eggs, yolks and whites, as the name or the counted words say them: "egg", "large egg yolks". */
export const isEgg = (name: string) => !/\bdozen\b/i.test(name)
  && /(?:(?:^|\s)(?:eggs?(?:\s+(?:yolks?|whites?))?|yolks?)|^whites?)$/i.test(name.replace(/\([^)]*\)/g, '').split(/[,;]/)[0].trim());

/** A scaled number of eggs is whole: the nearest, a half rounding up, never less than one. */
export const wholeEggs = (value: number) => Math.max(1, Math.floor(value + 0.5 + EPSILON));

// Kilograms and litres are not measured in halves: 1.1 kg doubled is 2.2 kg.
const DECIMAL = /^(?:kgs?|kilograms?|l|liters?|litres?)$/i;

function decimal(value: number, unit: string): Amount {
  const rounded = Math.round(value * 100) / 100;
  const word = /^(?:kilogram|liter|litre)s?$/i.test(unit) ? `${unit.replace(/s$/i, '')}${rounded > 1 ? 's' : ''}` : unit;
  return { value: rounded, unit: word, text: `${servingsText(rounded)} ${word}` };
}

/** `quantity` of `unit` (null or '' for a counted thing), times `factor`, as a kitchen can measure it. */
export function scaleAmount(quantity: number, unit: string | null, factor: number, system: System = 'written', egg = false): Amount {
  const given = unit === 'each' ? '' : unit ?? '';
  const value = quantity * factor;
  const other = inSystem(value, given, system);
  if (other) return other;
  const measure = measureOf(given);
  if (measure) return converted(value, measure, SHORT.test(given.replace(/\.$/, '')));
  // At the recipe's own size, the amount is the recipe's.
  if (factor !== 1 && DECIMAL.test(given)) return decimal(value, given);
  const one = PIECE.get(given.toLowerCase());
  // At the recipe's own size, an egg amount is the recipe's.
  // A counted thing that ends below one is said to the quarter, whichever way the servings went.
  const quarters = factor < 1 && (!unitOf(given) || value <= 1 / 4) || !unitOf(given) && value < 1;
  const rounded = egg && !one && factor !== 1 ? wholeEggs(value) : nearest(value, quarters ? QUARTERS : HALVES);
  const label = one ? (rounded > 1 ? PIECES.get(one)! : one) : given;
  return { value: rounded, unit: label, text: `${numberText(rounded)}${label ? ` ${label}` : ''}` };
}

// ---- amounts in an ingredient line

export const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘]|\d+\/\d+|\d{1,3}(?:,\d{3})+|\d*\.\d+|\d+|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])`;
const QUANTITY = String.raw`(${NUMBER})(?:(\s*(?:-|–|to|or)\s*)(${NUMBER}))?`;
// The units a size is given in, of a can, a bag or a bottle.
export const SIZE_UNITS = String.raw`fl\.? ?oz\.?|g|kg|ml|l|grams?|kilograms?|millilit(?:er|re)s?|lit(?:er|re)s?|oz\.?|ounces?|lbs?|pounds?`;

export const UNIT_WORDS = String.raw`fl\.?\s?oz\.?|fluid\s?(?:ounces?|oz)|gallons?|millilit(?:er|re)s?|mls|kgs?|${[...MEASURES.keys()].sort((a, b) => b.length - a.length).join('|')}|ml|kilograms?|grams?|g|litres?|liters?|l|cloves?|cans?|sticks?`;
const UNIT = String.raw`(${UNIT_WORDS})(?![\p{L}])\.?`;
// More of the same amount: "1 lb 4 oz", "1 cup plus 2 tbsp".
const MORE = String.raw`(?:(?:\s*[+&]\s*|\s+(?:plus|and)\s+|\s+)${NUMBER}\s*(?:${UNIT_WORDS})(?![\p{L}])\.?)`;
// A number that is the size of something, not an amount of it: "9-inch", "9x13".
const SIZE = /^\s*(?:-\s*\p{L}|x\s*\d+(?![\d.]|\s*(?:g|kg|ml|l|oz|lb)\b)|×|(?:inch|in\b|cm\b|°))/u;
// A size of two or three lengths, "23 x 36 cm", never scales. "2 x 30 cm bases" counts bases, so a
// small bare number before one length is left to the rules below.
const LENGTH = String.raw`(?:cm|mm|inch(?:es)?|in(?:\.|(?![\p{L}]))|″|")`;
// "1- x 1/4-inch": the hyphen waits for the length at the end.
const DASH = String.raw`(?:-(?=\s*[x×]))?`;
const DIMENSIONS = new RegExp(`(?<![\\d.,])(?<!\\d\\/)(${NUMBER})${DASH}(\\s*${LENGTH})?(?:\\s*[x×]\\s*${NUMBER}${DASH}(?:\\s*${LENGTH})?){0,1}\\s*[x×]\\s*${NUMBER}[\\s-]*${LENGTH}(?![\\p{L}])`, 'gu');
function sizesKept(text: string, change: (rest: string) => string): string {
  const kept: string[] = [];
  const masked = text.replace(DIMENSIONS, (size: string, first: string, unit: string | undefined) => {
    if (!unit && !/^\s*-/.test(size.slice(first.length)) && numberOf(first) < 7 && size.split(/[x×]/).length === 2) return size;
    kept.push(size);
    return '\uE000';
  });
  return change(masked).replace(/\uE000/g, () => kept.shift()!);
}

const PART = new RegExp(`(${NUMBER})\\s*(${UNIT_WORDS})(?![\\p{L}])`, 'giu');

// "2 and 1/8" is one number. "1/2 and 1/4" is two amounts, and stays two.
const AND_FRACTION = /(?<![\d/.,])(\d+)\s+and\s+(?=(?:\d{1,2}\/\d{1,2}|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])(?![\d/]))/gi;

// Fraction slashes, minus signs, "1-1/2" and "1 and 1/2" written the one way the
// rest reads. `join` is false where the recipe's own "and" is to be shown.
const plain = (text: string, join = true) => text
  .replace(/\u2044/g, '/')
  .replace(/(?<=[\d½¼¾⅓⅔⅛⅜⅝⅞]\s*)\u2212(?=\s*[\d½¼¾⅓⅔⅛⅜⅝⅞])/g, '-')
  .replace(/(?<![\d/.])(\d+)-(?=[1-7]\/[2-8](?!\d))/g, '$1 ')
  // "1,5" is one and a half; "1,000" is a thousand.
  .replace(/(?<![\d.,])(\d+),(\d{1,2})(?![,.]?\d)/g, '$1.$2')
  .replace(AND_FRACTION, join ? '$1 ' : '$&');

// Past this, a number is nothing anyone cooks with, and it is left as written.
const LIMIT = 100_000;
export const tooBig = (value: number) => !(value <= LIMIT);

export const numberOf = mentionValue;

/** One "quantity unit", or a range of them, scaled: each end is said by the same unit rules. */
function scaled(low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, factor: number, system: System, egg = false): string | null {
  const numbers = [low, high ?? low].map(numberOf);
  if (numbers.some(number => tooBig(number * factor))) return null;
  // "250g" stays closed up; a converted measure is written with a space.
  const closed = !gap && !measureOf(unit) && !converts(1000, unit, system);
  const [first, last] = numbers.sort((a, b) => a - b).map(number => {
    const amount = scaleAmount(number, unit, factor, system, egg);
    return closed ? { ...amount, text: `${servingsText(amount.value)}${amount.unit}` } : amount;
  });
  // Rounding to whole eggs can bring the two ends of a range together.
  if (!high || egg && first.text === last.text) return first.text;
  if (first.text === PINCH) return last.text === PINCH ? PINCH : `a pinch to ${last.text}`;
  // One unit after both ends where one holds both: "2-4 cups", but "1 lb–1 lb 4 oz".
  const simple = (end: Amount) => closed || end.text === `${servingsText(end.value)}${end.unit ? ` ${end.unit}` : ''}`;
  const kind = (end: Amount) => measureOf(end.unit) ?? PIECE.get(end.unit) ?? end.unit;
  if (simple(first) && simple(last) && kind(first) === kind(last)) return `${servingsText(first.value)}${join}${last.text}`;
  return `${first.text}${/[-–]/.test(join!) ? '–' : join}${last.text}`;
}

// The size of each kind of measure, in the smallest of its kind.
const SIZES: Partial<Record<Measure, ['volume' | 'weight', number]>> = {
  teaspoon: ['volume', 1], tablespoon: ['volume', 3], cup: ['volume', 48], pint: ['volume', 96], quart: ['volume', 192],
  ounce: ['weight', 1], pound: ['weight', 16],
};

/** The parts of a mixed amount such as "1 lb 4 oz", each a smaller measure of the same kind as the one before, or null. */
function mixedParts(amount: string) {
  const parts = [...amount.matchAll(PART)].map(([, number, unit]) => ({ number: numberOf(number), unit, measure: measureOf(unit)!, size: SIZES[measureOf(unit)!] }));
  const one = parts.length > 1 && parts.every(({ size }, i) => size
    && (i === 0 || size[0] === parts[i - 1].size![0] && size[1] < parts[i - 1].size![1]));
  return one ? parts : null;
}

/** A mixed amount such as "1 lb 4 oz" as one total, or null when its parts are not one amount. */
function together(amount: string, factor: number, system: System): string | null {
  const parts = mixedParts(amount);
  if (!parts || parts.some(({ number }) => tooBig(number * factor))) return null;
  const total = parts.reduce((sum, { number, size }) => sum + number * size![1], 0) * factor;
  const short = SHORT.test(parts[0].unit);
  const [of, to] = parts[0].size![0] === 'volume' ? ['teaspoon', short ? 'tsp' : 'teaspoon'] : ['ounce', short ? 'oz' : 'ounce'];
  return (inSystem(total, to, system) ?? converted(total, of as Measure, short)).text;
}

// A bare "c" or "C" is as often Celsius as cups, so it is cups only before a
// food, under 100, and with no talk of heat on the line. When in doubt, the line
// is left as written.
const HEAT = /°|\b(?:degrees?|temperature|oven|proof(?:ing)?|(?:pre)?heat(?:ed|ing)?)\b/i;
const FOOD_ADJECTIVES = 'all[- ]purpose|plain|self[- ]raising|bread|cake|whole[- ]wheat|whole|brown|white|granulated|powdered|packed|heavy|whipping|sour|skim|chicken|beef|vegetable|olive|hot|warm|cold|shredded|grated|chopped|diced|sliced|cooked|uncooked|rolled|dark|unsalted|salted|melted|softened|fresh|frozen|dried|ground|basmati|jasmine|coconut|almond|maple|tomato|lemon|orange|apple|peanut|semi-?sweet|boiling|lukewarm|firmly|sifted';
const FOODS = 'flour|sugar|water|milk|buttermilk|stock|broth|rice|oil|butter|cream|yogurt|yoghurt|oats?|juice|cheese|honey|syrup|wine|vinegar|sauce|beans?|lentils?|peas|nuts|walnuts|pecans|almonds|chips|raisins|cranberries|berries|tomatoes|onions?|carrots?|celery|spinach|mushrooms|corn|pasta|quinoa|couscous|breadcrumbs|crumbs|cocoa|mayonnaise|salsa|pumpkin|apples?|bananas?|coconut|mix|shortening|lard|molasses|cider|beer|coffee|tea|chocolate|sprouts|greens|basil|parsley|cilantro|herbs|chicken|vegetables|fruit|zucchini|potatoes|squash|kale|cabbage|cauliflower|broccoli|peppers|olives|granola|cornmeal|semolina|starch|half-and-half';
const BEFORE_FOOD = new RegExp(`^\\.?\\s+(?:of\\s+)?(?:(?:${FOOD_ADJECTIVES})[\\s-]+){0,3}(?:${FOODS})(?![\\p{L}])`, 'iu');

// "-ies" is the plural of "-y", as in "berries", except in these, whose single word ends "-ie",
// and "chillies", which is of "chilli".
const OF_IE = /^(?:(?:pot)?pies|\p{L}*(?:cookie|brownie|smoothie|veggie|blondie|hoagie|pierogie)s)$/iu;
const CHILLIES = /(chill?i)es$/i;

/** `word` as said of `quantity` of the thing: "egg" and "eggs". */
export function agreeWord(word: string, quantity: number): string {
  if (!/\p{L}/u.test(word)) return word;
  const piece = PIECE.get(word.toLowerCase());
  if (piece) return quantity > 1 ? PIECES.get(piece)! : piece;
  if (CHILLIES.test(word)) return quantity > 1 ? word : word.replace(CHILLIES, '$1');
  const singular = OF_IE.test(word) ? word.slice(0, -1) : [word.replace(/ies$/, 'y'), word.replace(/es$/, ''), word.replace(/s$/, '')]
    .find(one => one !== word && pluralizeName(one, 2) === word) ?? word;
  return quantity > 1 ? pluralizeName(singular, quantity) : singular;
}

// The ingredient's own name in the rest of a counted line: what comes before any
// note or closing bracket, without a package size such as "(14 oz)".
const NAMED = /^((?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-\p{L}+\s+)*)([^,(;:)\]]*)([\s\S]*)$/u;

// How it is prepared follows what is counted: "eggs lightly beaten", "eggs at
// room temperature". The noun is the last word before any of that.
const PREPARATION = /^(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|thawed|shaken|well|fine|thin|boneless|skinless|optional|room|temperature)$/iu;
const AFTER_NOUN = /^(?:as|of|or|and|for|to|plus|at|in|with|from|into|on)$/i;

/** A counted line's words after its number, and where the ingredient's own name ends among them. */
function countedName(rest: string) {
  const [, size, name, note] = NAMED.exec(rest)!;
  const words = name.split(/(\s+)/);
  const filled = words.flatMap((word, index) => word.trim() ? [index] : []);
  const stop = filled.findIndex(index => AFTER_NOUN.test(words[index]));
  const named = filled.slice(0, stop > 0 ? stop : filled.length);
  while (named.length > 1 && PREPARATION.test(words[named.at(-1)!])) named.pop();
  return { size, words, note, filled, noun: named.at(-1) };
}

function agreeName(rest: string, quantity: number): string {
  const { size, words, note, filled, noun } = countedName(rest);
  if (noun === undefined) return rest;
  // "1 large (about 2 cups) turnip": the size is not what is counted.
  if (/^(?:large|medium|small)$/i.test(words[noun]) && note.startsWith('(')) {
    // What is counted comes after the bracket, "(4 ounces) garlic head".
    return `${size}${words.join('')}${note.replace(/^(\([^)]*\)[^,;(]*?)(?<![\p{L}-])(\p{L}+)(?=\s*(?:[,;(]|$))/u,
      (all, before, word) => PIECE.has(word.toLowerCase()) ? `${before}${agreeWord(word, quantity)}` : all)}`;
  }
  const at = filled.find(index => PIECE.has(words[index].toLowerCase())) ?? noun;
  words[at] = agreeWord(words[at], quantity);
  return `${size}${words.join('')}${note}`;
}

// A line is scaled only when it opens with a number, a fraction or a range,
// after at most a bullet, and a unit or a word follows.
const LINE = new RegExp(`^([^\\p{L}\\p{N}½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘.(]*)${QUANTITY}`, 'iu');
const AT_AMOUNT = new RegExp(`${QUANTITY}(\\s*)${UNIT}(${MORE}*)`, 'iuy');
// The same amount said again, "1 cup (240 ml)", or the far end of a range that
// repeats its unit, "1 cup to 2 cups".
const AGAIN = new RegExp(`^(\\)?\\s*(?:[(/]|-|–|to\\b|or\\b)\\s*)${QUANTITY}(\\s*)${UNIT}`, 'iu');
// Beside a container a weight is the size of each one, not the amount again.
export const CONTAINER = /^(?:cans?|tins?|packages?|packets?|packs?|jars?|bottles?)$/i;

function scaleAgain(text: string, factor: number, system: System): string {
  const found = AGAIN.exec(text);
  if (!found) return text;
  const [all, open, low, join, high, gap, unit] = found;
  const kept = factor === 1 && !converts(numberOf(low), unit, system);
  const same = maybeCelsius(unit) ? null : kept ? all.slice(open.length) : scaled(low, join, high, gap, unit, factor, system);
  return same === null ? text : `${open}${same}${scaleAgain(text.slice(all.length), factor, system)}`;
}

// ---- the same amount given twice, "1 cup (120 g)"

type Said = { low: string; join?: string; high?: string; gap: string; unit: string };

/** Of one amount given in several units, the one to say in `system`: the recipe's own figure beats a converted one, and in metric its weight beats any volume. */
function preferred(all: Said[], system: System): Said {
  const of = (one: Said) => unitOf(one.unit)!;
  if (system === 'metric') {
    return all.find(one => of(one).of === 'metric' && of(one).kind === 'weight') ?? all.find(one => of(one).kind === 'weight')
      ?? all.find(one => of(one).of === 'metric') ?? all[0];
  }
  return all.find(one => of(one).of === 'us') ?? all[0];
}

// "120g/ml" is one figure, read as the weight: the "ml" after it has no number of its own.
const ONE = String.raw`(?:(?:about|approx\.?)\s+)?${QUANTITY}\s*(?:${UNIT_WORDS})(?![\p{L}])\.?(?:(?<=\d\s*g)\s*\/\s*ml(?![\p{L}]))?`;
// "(120 g)", "(8 oz/225 g)" or "/ 120 g", straight after an amount; `LATER` is the same in
// brackets further on, after the ingredient's name: "1 cup flour (120 g)".
const asidesIn = (open: string, close: string) => {
  const brackets = `\\s*${open}\\s*${ONE}(?:\\s*[/;,]\\s*${ONE})*\\s*${close}`;
  return { straight: new RegExp(`^(?:${brackets}|\\s*/\\s*${ONE})`, 'iu'), later: new RegExp(brackets, 'iu') };
};
const ROUND = asidesIn(String.raw`\(`, String.raw`\)`);
// Square brackets are read in metric only, so that imperial stays as it was.
const SQUARE_TOO = asidesIn(String.raw`[(\[]`, String.raw`[)\]]`);

// A part of a note that holds amounts and nothing else: "240 ml / 120 g", "or 2 tbsp".
const AMOUNTS_ONLY = new RegExp(`^\\s*[(\\[]?\\s*(?:or\\s+)?${ONE}(?:\\s*/\\s*${ONE})*\\s*[)\\]]?\\s*$`, 'iu');

// Where a note is split into its parts. The comma of "1,134 g" is inside a number.
export const NOTE_BREAK = String.raw`(?:;|,(?!(?<=\d,)\d{3}(?!\d)))`;

/** A note without the amounts in it, for a row that already says them. */
export function withoutAmounts(notes: string): string | null {
  return notes.split(new RegExp(NOTE_BREAK)).filter(part => !AMOUNTS_ONLY.test(plain(part))).join(',').trim() || null;
}

// An amount by itself, mixed, ranged or a range's far end: "120 g", "8 oz/225 g", "1 cup plus 2 tbsp", "to 2 cups".
const MEASURED = String.raw`(?:range\s+(?:of\s+)?)?(?:to\s+)?${ONE}${MORE}*(?:\s*\/\s*${ONE}${MORE}*)*`;
const MEASURED_PART = new RegExp(`^\\s*\\/?\\s*${MEASURED}\\s*$`, 'iu');
// An amount and then what stays: "240 ml chilled", "20 g leaves", "20 g (about 1 small bunch)".
const MEASURED_THEN = new RegExp(`^(\\s*)(${MEASURED})(?:\\s+([^\\d([]+)|(\\s*[([].*))$`, 'iu');
const PART_OF = /^(?:leaf|leaves|sprigs?|stalks?|ribs?)$/i;
const SPAN = new RegExp(`${QUANTITY}\\s*(${UNIT_WORDS})(?![\\p{L}])`, 'giu');
// From here on a figure is something the recipe adds or shares out; "1 cup plus 2 tbsp" is still one amount.
const ADDED = new RegExp(`\\bdivided\\b|(?<!(?:${UNIT_WORDS})\\.?\\s*)(?:\\bplus\\b|\\+)`, 'iu');
const PER_ONE = /^[\s)\]]*(?:each|apiece|per)\b|\b(?:each|apiece|per)\b/i;

/** Whether `text`, amounts alone, can be `quantity` of `unit` said another way. */
function saysAgain(text: string, quantity: number, unit: Pick<Unit, 'kind' | 'size'>): boolean {
  return plain(text).split(/(?<!\d)\/|\/(?!\d)|[;,](?!\d)/).every(said => {
    const amounts = [...said.matchAll(SPAN)].map(([, low, , high, measure]) => ({ low: numberOf(low), high: high ? numberOf(high) : null, of: unitOf(measure) }));
    // A weight and a volume can't be checked against each other; two of a kind can.
    if (amounts.some(one => one.of?.kind !== unit.kind)) return true;
    const near = (value: number) => value > quantity * unit.size * 0.85 && value < quantity * unit.size * 1.18;
    // "to 2 cups" is the far end of the row's own range; another range is the amount where one end is.
    if (amounts.some(one => one.high !== null) || /^\W*(?:range\W+)?(?:of\W+)?to\b/i.test(said)) {
      return /^\W*to\b/i.test(said) || amounts.some(one => near(one.low * one.of!.size) || near(one.high! * one.of!.size));
    }
    return near(amounts.reduce((sum, one) => sum + one.low * one.of!.size, 0));
  });
}

/**
 * A note, or the words of a line after its amount, without the figures that only say that amount
 * again in another measure, for an amount a person has corrected. What an extra, a share or one
 * container holds stays, and so does whatever is not sure.
 */
export function withoutOldMeasure(text: string, quantity: number, unit: string | null): string {
  // A stick of butter is 113 g.
  const measure = unitOf(unit) ?? (/^sticks?$/i.test(unit ?? '') ? { kind: 'weight' as const, size: 113 } : null);
  if (!measure) return text;
  const added = ADDED.exec(text)?.index ?? text.length;
  const again = (said: string) => saysAgain(said, quantity, measure);
  const parts = (words: string) => {
    const split = words.split(new RegExp(`(${NOTE_BREAK})`));
    // The parts are at the even places, what stood between them at the odd ones.
    let changed = false;
    const kept = split.flatMap((part, at) => {
      if (at % 2) return [];
      const then = MEASURED_THEN.exec(part);
      const left = MEASURED_PART.test(plain(part)) && again(part) ? ''
        : then && (then.at(-1) !== undefined || then.at(-2)!.trim().split(/\s+/).every(word => PREPARATION.test(word) || PART_OF.test(word))) && again(then[2])
          ? `${then[1]}${then.at(-2) ?? then.at(-1)!.trimStart()}` : part;
      changed ||= left !== part;
      return left.trim() ? [{ left, before: split[at - 1] ?? '' }] : [];
    });
    // Nothing to take out leaves the words exactly as they were.
    if (!changed) return words;
    return kept.map(({ left, before }, at) => (at ? before : left === split[0] ? '' : ' ') + (at ? left : left.replace(/^ +(?= )/, ''))).join('');
  };
  // The comma or space before what is added stays with it.
  const before = text.slice(0, added).replace(/[\s,;]+$/, '');
  const head = before
    // "/ 120 g" straight after the amount.
    .replace(new RegExp(`^\\s*\\/\\s*${ONE}(?:\\s*\\/\\s*${ONE})*`, 'iu'), said => (again(said.replace('/', '')) ? '' : said))
    .replace(/\s*[([]([^()[\]]*)[)\]]/g, (aside, inner: string, at: number) => {
      if (PER_ONE.test(inner) || /^\s*(?:each|apiece)\b/i.test(text.slice(at + aside.length))) return aside;
      const left = parts(inner).trim();
      return left === inner.trim() ? aside : left ? aside.replace(inner, left) : '';
    });
  return `${parts(head)}${text.slice(before.length)}`;
}

const EACH_SAID = new RegExp(`${QUANTITY}(\\s*)${UNIT}`, 'giu');

const saidIn = (text: string): Said[] => [...text.matchAll(EACH_SAID)].map(([, low, join, high, gap, unit]) => ({ low, join, high, gap, unit }));

// A size printed on a package or a piece: "(14 oz)", "(6 oz each)", "14-ounce".
const SIZED = new RegExp(`(\\((?:\\s*about)?\\s*)(${NUMBER})(\\s*-?\\s*)${UNIT}(?=(?:\\s+each)?\\s*\\))|(?<![\\d/.])(${NUMBER})-${UNIT}`, 'giu');

/** The sizes a text gives for one package or piece, in `system`. They are never multiplied. */
export function sizesIn(text: string, system: System): string {
  if (system === 'written') return text;
  return text.replace(SIZED, (all, open, number, _gap, unit, bare, bareUnit) => {
    const amount = inSystem(numberOf(number ?? bare), unit ?? bareUnit, system);
    return !amount ? all : number ? `${open}${amount.text}` : amount.text.replace(' ', '-');
  });
}

const WEIGHED = new RegExp(`(?<![\\d/.,])${QUANTITY}(\\s*)(pounds?|lbs?|ounces?|oz|kilograms?|kgs?|grams?|g)(?![\\p{L}])\\.?${MORE}*`, 'giu');

// Whether a text already gives a weight in a system, however written: "170g", "8-ounce", "/400g".
const WEIGHS_IN = { metric: /[\d½¼¾⅓⅔⅛]\s*-?\s*(?:kg|g|kilograms?|grams?)(?![\p{L}])/iu, imperial: /[\d½¼¾⅓⅔⅛]\s*-?\s*(?:oz|ounces?|lbs?|pounds?)(?![\p{L}])/iu };

/**
 * The weights still left in a counted thing's note, "3 pound", said in `system`. Each is the size of
 * one, so never multiplied. A note that already gives a weight in `system`, "4 ounces; 57 g", stays.
 */
export const weightsIn = (text: string, system: System, note = text) => system === 'written' || WEIGHS_IN[system].test(note) ? text
  : text.replace(WEIGHED, (all, low, join, high, gap, unit) => {
    // Two amounts that are no one mixed weight, "3 pound and 2 tablespoons", stay in the recipe's words.
    if ([...all.matchAll(PART)].length > 1 && (high || !mixedParts(all))) return all;
    const said = mixedParts(all) ? together(all, 1, system) : scaled(low, join, high, gap || ' ', unit, 1, system);
    // Where only the spacing would change, "20g", the recipe's own stands.
    return said === null || said.replace(/\s/g, '') === all.replace(/[\s.]/g, '') ? all : `${said}${all.endsWith('.') ? '.' : ''}`;
  });

// A part of a note that is nothing but an amount: "180 g", "(about 8 oz)".
const RESTATED = new RegExp(`^(\\(?\\s*(?:(?:about|approx\\.?|or)\\s+)?)${QUANTITY}(\\s*)${UNIT}(\\s*\\)?)$`, 'iu');

/** A note's restatement of a measured amount, grown with it; everything else as written. */
export function noteEquivalent(notes: string, unit: string | null, factor: number, system: System = 'written'): string {
  return !unit || CONTAINER.test(unit) || factor === 1 && system === 'written' ? notes : eachAmount(notes, factor, system);
}

/** A container's note gives the size of one: converted to `system`, never multiplied. */
export const sizeNote = (notes: string, system: System) => system === 'written' ? notes : sizesIn(eachAmount(notes, 1, system), system);

// Between two ways of saying one amount, "170g/12 Tbsp"; the slash of "1/2" is not one.
const OTHERWISE = /((?<!\d)\s*\/\s*|\s+\/\s+|\s*\|\s*)/;

// Every part of a note that is nothing but amounts, scaled and in `system`.
function eachAmount(notes: string, factor: number, system: System): string {
  return notes.split(/(;\s*|,\s+)/).map(part => {
    const pieces = part.split(OTHERWISE);
    // At the recipe's own size, a note that says one amount two ways stays as written.
    if (pieces.length > 1 && factor === 1) return part;
    const fluid = fluidOunces(saidIn(plain(part)), system);
    const said = pieces.map((one, index) => {
      if (index % 2) return one;
      const found = RESTATED.exec(plain(one));
      if (!found || maybeCelsius(found[6])) return null;
      const [, open, low, join, high, gap, of, close] = found;
      // An "oz" read as fluid ounces is grown, and never called a weight.
      const into = fluid.some(other => other.unit === of) ? 'written' : system;
      if (factor === 1 && !converts(numberOf(low), of, into)) return one;
      const same = scaled(low, join, high, gap, of, factor, into);
      return same === null ? null : `${open}${same}${close}`;
    });
    return said.includes(null) ? part : said.join('');
  }).join('');
}

// ---- amounts further along a line

// Where a weight after a count of these is usually the weight of each.
const PORTIONS = /\b(?:fillets?|breasts?|thighs?|chops?|portions?)\b/i;
const ADJ = '(?:large|small|smaller|medium|big|thick|thin|ordinary|regular|standard|ripe|stock|fresh|whole)';
const PACKAGE_WORD = new RegExp(`^(\\s*(?:x\\s*)?(?:(?:\\[[^\\]]+\\]|\\([^)]+\\)|\\d[^\\s,;()]*\\s?(?:g|kg|ml|l|oz|ounces?|-\\p{L}+)\\.?)\\s+|${ADJ}\\s+)?)(can|tin|jar|package|packet|pack|bottle|block|bag|carton|box|tub|pouch|container|one)(e?s)?(?![\\p{L}])`, 'iu');

// "1 carrots yield" and "1 ordinary oranges": one of them is said as one.
const PLURAL_NEXT = new RegExp(`^(\\s+(?:${ADJ}\\s+)?)(\\p{L}+s)(?![\\p{L}])(\\s+yield(?![\\p{L}]))?`, 'u');

// A counting word that ends what is said, "from 1 bunch", "1 big handful", "1 slice": not "1 loaf pan".
const HELD = new RegExp(`^(\\s+(?:${ADJ}\\s+)?)(${Object.keys(COUNTING).join('|')})(?=\\s*(?:[,;)\\]]|$))`, 'iu');

// One counted thing that ends what is said, "from about 1 lime": it takes its plural as a name does.
const SOURCE = /(?:\b(?:from|about|approx\.?|approximately|using|zest of|juice of)\s+|\(\s*)$/i;
// "or 1 small onion": after "or" only a size word says a thing follows, "or 24 dried" does not.
const OR_BEFORE = /\bor\s+$/i;
const SIZE_WORD_NEXT = new RegExp(`^\\s+${ADJ}\\s`, 'u');
const ONE_THING = new RegExp(`^(\\s+(?:${ADJ}\\s+)?)(\\p{L}+)(?=\\s*(?:[,;)\\]]|$)|\\s+reserved\\b)`, 'u');
const NO_THING = new RegExp(`^(?:${ADJ}|bigger|ones?|more|total|each|reserved)$`, 'i');

// Where the words a bare number counts end.
const COUNTED_END = /[()[\]/.:,;\d½¼¾]|\s-\s|\s(?=(?:yields?|total|each)(?![\p{L}]))/iu;
// Words that leave what is counted to the line: "or 2 small ones".
const OF_THE_LINE = /^(?:large|small|smaller|medium|big|bigger|ones?|more)$/i;

/** Whether a bare number further along counts eggs, and the words to agree with it where it names them. */
function countedAfter(after: string, eggLine: boolean): { egg: boolean; phrase: string } {
  const phrase = after.split(COUNTED_END)[0];
  const { words, noun } = countedName(phrase);
  if (noun === undefined || OF_THE_LINE.test(words[noun])) return { egg: eggLine, phrase: '' };
  const egg = isEgg(words.slice(0, noun + 1).join(''));
  return { egg, phrase: egg ? phrase : '' };
}

type LineContext = Context & { eggs: boolean; bare: boolean };

// "2 chickens, 3 pound": a weight written out in the singular after a count is the size of one when
// it is more than one. "1 pound" and "1/2 pound" are singular anyway, "lb" has no plural, and
// "14 ounce total" says it is all of them.
const sizeOfOne = (text: string, one: Mention) => /^(?:pound|ounce|gram|kilogram)$/i.test(one.unit ?? '') && mentionValue(one.high ?? one.low) > 1
  && !/^\s*(?:in )?total\b/i.test(text.slice(one.end));

/** What the line as a whole says about the numbers further along it. */
function lineContext(quantity: number | null, unit: string | null, words: string, eggs: boolean): LineContext {
  const measured = (one: Mention) => {
    const of = unitOf(one.unit ?? null);
    return of && { kind: of.kind, size: mentionValue(one.low) * of.size };
  };
  const own = unitOf(unit);
  return {
    repeats: one => {
      const said = measured(one);
      return Boolean(said && own && quantity !== null && said.kind === own.kind && Math.abs(said.size / (quantity * own.size) - 1) < 0.001);
    },
    // Within a few percent, as ounces are rounded to grams.
    holds: (all, one) => {
      const total = measured(all);
      const each = measured(one);
      return Boolean(total && each && (quantity ?? 0) > 1 && total.kind === each.kind && Math.abs(total.size / (quantity! * each.size) - 1) < 0.03);
    },
    resized: true, eggs, quantity, packaged: CONTAINER.test(unit ?? ''), counted: !own, measured: Boolean(own), bare: !unit, beforeName: false,
    pieces: (quantity ?? 0) >= 2 && !own && PORTIONS.test(words),
  };
}

const FILLING = new RegExp(FILLED, 'i');

/** One grown amount as it is written, or null where it cannot be said. */
function said(text: string, one: Mention, factor: number, system: System, egg: boolean): { text: string; value: number } | null {
  const all = text.slice(one.start, one.end);
  const stop = all.endsWith('.') ? '.' : '';
  // A rounded spoon doubled is two rounded spoons, never a bigger measure that loses the word. Each
  // part of "1 heaping cup 2 tbsp" grows in its own measure.
  if (one.unit && FILLING.test(one.gap)) {
    const grown = (word: string) => scaleAmount(numberOf(word), '', factor, 'written');
    const named = (unit: string, value: number) => unit.replace(/^(cup|teaspoon|tablespoon)s?$/i, (_, word: string) => value > 1 ? `${word}s` : word);
    const [low, high] = [one.low, one.high ?? one.low].map(grown);
    const rest = all.slice(all.indexOf(one.gap + one.unit) + (one.gap + one.unit).length)
      .replace(new RegExp(`(${NUMBER})(\\s*)(${UNIT_WORDS})(?![\\p{L}])`, 'giu'), (_, word: string, gap: string, unit: string) => `${grown(word).text}${gap}${named(unit, grown(word).value)}`);
    return { text: `${one.high ? `${low.text}${one.join}` : ''}${high.text}${one.gap}${named(one.unit, high.value)}${rest || stop}`, value: high.value };
  }
  if (one.unit) {
    const fluid = fluidOunces(saidIn(text), system).some(other => other.unit === one.unit);
    // Square brackets are read in metric only, so elsewhere their figure keeps its unit.
    const squared = system === 'imperial' && /\[[^\]]*$/.test(text.slice(0, one.start));
    const into = fluid || squared ? 'written' : system;
    const low = String(mentionValue(one.low));
    const high = one.high ? String(mentionValue(one.high)) : undefined;
    const amount = one.mixed ? together(all, factor, into) : scaled(low, one.join, high, one.gap, one.unit, factor, into);
    return amount === null ? null : { text: `${amount}${stop}`, value: mentionValue(one.high ?? one.low) * factor };
  }
  const numbers = [one.low, one.high ?? one.low].map(mentionValue);
  if (numbers.some(number => !Number.isFinite(number) || tooBig(number * factor))) return null;
  const [low, high] = numbers.map(number => {
    const { value, text: figure } = scaleAmount(number, '', factor, 'written', egg);
    const spoken = !/\d/.test(`${one.low}${one.high ?? ''}`) && SPOKEN[value - 1];
    return { value, text: spoken || figure };
  });
  return { text: one.high && !(egg && low.text === high.text) ? `${low.text}${one.join}${high.text}` : high.text, value: high.value };
}

// "one batch", "one recipe of", "one strip", "1 slice", "1 stock cube": agree with the number.
const AMOUNT_WORD = new RegExp(`^(\\s+(?:${ADJ}\\s+)?)(batch|recipe|strip|scoop|slice|cube|sheet(?!\\s+(?:pan|tray)))(?![\\p{L}])`, 'iu');

/** `text` with every further amount of the ingredient at `factor` times the recipe; sizes stay. */
function growAmounts(text: string, factor: number, system: System, context: LineContext): string {
  const words = plain(text);
  const pattern = { number: NUMBER, unit: UNIT_WORDS };
  const all = mentions(words, pattern);
  let out = '';
  let done = 0;
  const summed = summingIndices(words, all, context.quantity ?? 0);
  all.forEach((one, index) => {
    if (!grows(words, all, index, pattern, context, summed) || context.bare && sizeOfOne(words, one)) return;
    const counted = countedAfter(words.slice(one.end), context.eggs);
    const grown = said(words, one, factor, system, !one.unit && counted.egg);
    if (!grown) return;
    out += words.slice(done, one.start) + grown.text;
    done = one.end;
    // "160g/ml" said in ounces is a weight alone: "5½ oz/ml" is no measure.
    if (system === 'imperial' && unitOf(one.unit)?.of === 'metric' && unitOf(one.unit)!.kind === 'weight') done += /^\s*\/\s*ml(?![\p{L}])/iu.exec(words.slice(done))?.[0].length ?? 0;
    // "one 15-ounce can" doubled is "two 15-ounce cans".
    if (one.unit) return;
    const sized = context.resized && SIZED_ONES.exec(words.slice(done));
    if (sized) {
      out += `${sized[1]}${agreeWord(sized[2], grown.value)}`;
      done += sized[0].length;
      return;
    }
    const packaged = PACKAGE_WORD.exec(words.slice(done));
    if (packaged) {
      const [matched, size, word] = packaged;
      out += `${size}${agreeWord(word, grown.value)}`;
      done += matched.length;
      return;
    }
    if (counted.phrase) {
      out += agreeName(counted.phrase, grown.value);
      done += counted.phrase.length;
      return;
    }
    const held = grown.value > 1 && (HELD.exec(words.slice(done)) ?? AMOUNT_WORD.exec(words.slice(done)));
    if (held) {
      out += `${held[1]}${agreeWord(held[2], grown.value)}`;
      done += held[0].length;
      return;
    }
    const thing = grown.value > 1 && (SOURCE.test(words.slice(0, one.start)) || OR_BEFORE.test(words.slice(0, one.start)) && SIZE_WORD_NEXT.test(words.slice(done)) || /^\s+\p{L}+\s+reserved\b/u.test(words.slice(done))) && ONE_THING.exec(words.slice(done));
    if (thing && !NO_THING.test(thing[2]) && !unitOf(thing[2])) {
      out += `${thing[1]}${agreeWord(thing[2], grown.value)}`;
      done += thing[0].length;
      return;
    }
    const single = grown.value <= 1 && PLURAL_NEXT.exec(words.slice(done));
    if (!single) return;
    const [matched, size, word, yields] = single;
    out += `${size}${agreeWord(word, 1)}${yields ? `${yields}s` : ''}`;
    done += matched.length;
  });
  return done ? out + words.slice(done) : text;
}

/** A note's own amounts, grown with its line's: "dark (110 grams)", "about 4". */
export function noteAmounts(notes: string, factor: number, system: System, line: { quantity: number; unit: string | null; name: string; resized?: boolean }): string {
  const context = lineContext(line.quantity, line.unit, `${line.name} ${notes}`, isEgg(line.name));
  return growAmounts(notes, factor, system, { ...context, resized: line.resized ?? true, row: line });
}

/**
 * Where a note starts to share the count out, "2 grated … 1 cut into wedges"; null where it does not.
 * From there on it is about all of the ingredient, so a step that takes part of it says it whole. What
 * stands before, "(1 lb):", says the row's own amount again and follows the step.
 */
export function dividedFrom(notes: string, quantity: number, counted = true): number | null {
  return divisionStart(notes, { number: NUMBER, unit: UNIT_WORDS }, quantity, counted);
}

// A note's parts, and "+" or "plus" before one the recipe adds: "large + 1 egg yolk".
const NOTE_PARTS = /(;\s*|,\s+|\s*\+\s+|\bplus\s+)/i;

/**
 * A note at another size. An added part is scaled as a line of its own; the parts between are grown
 * together by `grow`, which reads them as one. Nothing goes through both, so nothing is multiplied twice.
 */
export function growNote(notes: string, factor: number, system: System, grow: (own: string) => string, resized = factor !== 1): string {
  return sizesKept(notes, masked => {
    const parts = masked.split(NOTE_PARTS);
    let out = '';
    let own = '';
    for (let index = 0; index < parts.length; index += 2) {
      const before = parts[index - 1] ?? '';
      if (/\+|plus/i.test(before)) {
        const added = scaleLine(parts[index], factor, system);
        // "plus zest of one lime" opens with no number, and is read as the note's own words are.
        out += `${own && grow(own)}${before}${resized && added === parts[index] ? grow(added) : sizesIn(added, system)}`;
        own = '';
      } else if (own) own += before + parts[index];
      else {
        out += before;
        own = parts[index];
      }
    }
    return pinchSaid(`${out}${own && grow(own)}`);
  });
}

// Beside ml, litres, cups or fluid ounces, "oz" is fluid ounces: "(240 ml / 8 oz)".
const isOunce = (one: Said) => unitOf(one.unit)?.kind === 'weight' && unitOf(one.unit)!.size === OUNCE_G;
const isPoured = (one: Said) => unitOf(one.unit)?.kind === 'volume' && unitOf(one.unit)!.size !== TEASPOON_ML && unitOf(one.unit)!.size !== TEASPOON_ML * 3;
const fluidOunces = (given: Said[], system: System) => system === 'metric' && given.some(isPoured) ? given.filter(isOunce) : [];

// One figure in one unit, or in two: "2 lb 4 oz".
const SIDE = String.raw`(${NUMBER})\s*(${UNIT_WORDS})(?![\p{L}])\.?(?:\s*(${NUMBER})\s*(${UNIT_WORDS})(?![\p{L}])\.?)?`;
// A part of a note that says one amount twice, "1.2 litres/2 pints", with at most a remark in brackets after it.
const TWICE = new RegExp(`^\\(?\\s*(?:(?:about|approx\\.?|or)\\s+)?${SIDE}\\s*\\/\\s*(?:(?:about|approx\\.?)\\s+)?${SIDE}\\s*\\)?(\\s+\\(.*)?$`, 'iu');

/** One side of `TWICE` as a single figure in its first unit; null where its two units do not add up. */
function side(number: string, unit: string, more?: string, of?: string): Said | null {
  const first = unitOf(unit);
  if (!first) return null;
  if (!more) return { low: number, gap: ' ', unit };
  const second = unitOf(of!);
  if (second?.kind !== first.kind) return null;
  return { low: String(numberOf(number) + numberOf(more) * second.size / first.size), gap: ' ', unit };
}

// "divided into ½ cup, …": from there on a measure of the shares' kind is a share, not the amount a second way.
const DIVIDED_AMOUNTS = new RegExp(String.raw`\bdivided\s+into\s+(?:about\s+)?(?:${NUMBER})\s*(${UNIT_WORDS})(?![\p{L}])`, 'iu');

/**
 * A reading's note that restates its amount in another unit: in `system` only one
 * of the two is said. Gives the amount to say, when it is not the reading's own,
 * and the note without the restatements.
 */
export function restated(notes: string | null | undefined, quantity: number, unit: string | null, system: System): { quantity: number; unit: string | null; notes: string | null } {
  const own = { quantity, unit, notes: notes ?? null };
  if (system === 'written' || !notes || !unitOf(unit)) return own;
  const parts = notes.split(/(;\s*|,\s+)/);
  const others: Said[] = [];
  const rest: string[] = [];
  // "4 sticks" is no weight or volume, and shares nothing out.
  const shares = parts.findIndex(part => unitOf(DIVIDED_AMOUNTS.exec(plain(part))?.[1]));
  const kind = unitOf(DIVIDED_AMOUNTS.exec(plain(parts[shares] ?? ''))?.[1])?.kind;
  // A bracket that holds the division ends the shares where it closes.
  const depth = (text: string) => text.split(/[([]/).length - text.split(/[)\]]/).length;
  const held = depth(parts.slice(0, shares + 1).join('').split(/divided\s+into/i)[0]);
  const closed = held > 0 ? parts.findIndex((_, index) => index >= shares && depth(parts.slice(0, index + 1).join('')) < held) : -1;
  const isShare = (index: number, said: Said[]) => shares >= 0 && index > shares && (closed < 0 || index <= closed) && said.some(one => unitOf(one.unit)!.kind === kind);
  const without = (part: string, index: number): string => {
    if (index % 2 || index === shares) return part;
    const twice = TWICE.exec(plain(part));
    if (twice) {
      const both = [side(twice[1], twice[2], twice[3], twice[4]), side(twice[5], twice[6], twice[7], twice[8])];
      if (!both.every(one => one !== null) || isShare(index, both)) return part;
      // "500 g flour, 100g/3.5oz for dusting": a pair of the amount's own kind is about it only where one side is near it.
      const lead = unitOf(unit)!;
      const alike = both.filter(one => unitOf(one.unit)!.kind === lead.kind);
      if (alike.length && !alike.some(one => Math.abs(numberOf(one.low) * unitOf(one.unit)!.size / (quantity * lead.size) - 1) < 0.1)) return part;
      others.push(...both);
      // A remark in brackets follows what stands before it without the comma.
      if (twice[9] && index) rest[index - 1] = ' ';
      return twice[9]?.trim() ?? '';
    }
    const found = RESTATED.exec(plain(part));
    if (!found || found[4] || !unitOf(found[6])) return part;
    const said = { low: found[2], gap: ' ', unit: found[6] };
    if (isShare(index, [said])) return part;
    others.push(said);
    return '';
  };
  for (const [index, part] of parts.entries()) rest.push(without(part, index));
  if (!others.length) return own;
  const lead: Said = { low: String(quantity), gap: ' ', unit: unit! };
  const fluid = fluidOunces(others, system);
  const chosen = preferred([lead, ...others.filter(one => !fluid.includes(one))], system);
  const left = rest.join('').replace(/^[\s,;]+|[\s,;]+$/g, '').replace(/([,;]\s*){2,}/g, '$1') || null;
  return chosen === lead ? { quantity, unit, notes: left } : { quantity: numberOf(chosen.low), unit: chosen.unit, notes: left };
}
// A number that is a temperature or a time, not a count.
const HEAT_OR_TIME = /^\s*(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?)(?![\p{L}]))/u;
// A size may come before the word: "1 9-inch pie crust".
const FOOD_WORD = /^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u;

// The measures an estimated weight is given for.
const SPOONED = new Set<Measure | undefined>(['teaspoon', 'tablespoon', 'cup']);

/**
 * The grams to say for a line's amount, and each way the line gives that amount's low end as a
 * volume, in ml at the recipe's own size. `given` is the recipe's own weight, not an estimate.
 */
export type Weight = { said: string; ml: number[]; given: boolean };

// The far end of a range that repeats its unit: "to 2 cups" in "1 cup to 2 cups flour".
const FAR_END = new RegExp(`^\\s*(?:-|–|to\\b|or\\b)\\s*(${NUMBER})\\s*${UNIT}`, 'iu');

/** The estimate for a line's amount; null where it is not a cup or spoon amount of a sure ingredient. */
function weighed(figures: Said, total: string | null, after: string, factor: number): { said: string; rest: string } | null {
  const unit = unitOf(figures.unit);
  if (unit?.kind !== 'volume') return null;
  const far = total || figures.high ? null : FAR_END.exec(after);
  const farUnit = far && unitOf(far[2]);
  const words = farUnit?.kind === 'volume' ? after.slice(far![0].length) : after;
  // What follows "plus 2 tbsp" is an amount of its own.
  const perCup = gramsPerCup(words.split(/\s(?:plus|\+)\s+(?=[\d½¼¾⅓⅔⅛⅜⅝⅞])/i)[0]);
  if (!perCup) return null;
  // "1 cup plus 2 tbsp" is one amount, and `total` is all of it.
  const parts = total ? [...total.matchAll(PART)].map(([, number, one]) => numberOf(number) * unitOf(one)!.size) : null;
  const ml = parts ? [parts.reduce((sum, part) => sum + part, 0)]
    : [figures.low, ...figures.high ? [figures.high] : []].map(number => numberOf(number) * unit.size);
  if (farUnit?.kind === 'volume') ml.push(numberOf(far![1]) * farUnit.size);
  const scaled = ml.map(one => one * factor);
  // "or" offers one amount or the other, and is no range; a range never runs backwards.
  const either = /\bor\b/i.test(figures.join ?? (farUnit?.kind === 'volume' ? far![0] : ''));
  const said = either ? scaled.map(one => aboutGrams([one], perCup)).join(' or ') : aboutGrams(scaled.sort((a, b) => a - b), perCup);
  return { said, rest: words };
}

/**
 * The amount that opens `line`, scaled and in `system`; the line as it is where it opens with none.
 * With `weights`, a cup or spoon amount in metric is said as an estimated weight where one is sure,
 * and each estimate is added to the list.
 */
function scaleOpening(line: string, factor: number, system: System, weights?: Weight[]): string {
  const found = LINE.exec(line);
  if (!found) return line;
  const [whole, lead, low, join, high] = found;
  if (SIZE.test(line.slice(whole.length)) || [low, high ?? low].some(words => tooBig(numberOf(words) * factor))) return line;
  AT_AMOUNT.lastIndex = lead.length;
  const measured = AT_AMOUNT.exec(line);
  let amount: string;
  let after: string;
  let context: LineContext | undefined;
  if (measured) {
    const [matched, , , , gap, unit, more] = measured;
    const mixed = !high && more ? together(matched, factor, system) : null;
    const said = mixed === null ? matched.slice(0, matched.length - (more?.length ?? 0)) : matched;
    after = line.slice(lead.length + said.length);
    const following = line.slice(lead.length + matched.length - (more?.length ?? 0) - (unit.length + 1));
    // "2 c plus 2 tbsp" is cups: no temperature has spoons added to it.
    if (maybeCelsius(unit) && (numberOf(high ?? low) >= 100 || HEAT.test(line) || !mixedParts(matched) && !BEFORE_FOOD.test(following.slice(following.indexOf(unit) + 1)))) return line;
    // "1 cup (120 g)" gives the amount twice: one of the two is said.
    let chosen: Said = { low, join, high, gap, unit };
    // What follows "plus" is an amount of its own, with its own brackets.
    const plus = after.search(/\s(?:plus|\+)\s/i);
    const itsOwn = plus < 0 ? after : after.slice(0, plus);
    const patterns = system === 'metric' ? SQUARE_TOO : ROUND;
    let aside = system !== 'written' && !CONTAINER.test(unit) && unitOf(unit) ? patterns.straight.exec(itsOwn) ?? patterns.later.exec(itsOwn) : null;
    // The figures the line gives this amount in, its own first. In metric a second bracket is read too.
    const figures: Said[] = [chosen];
    let left = itsOwn;
    let poured = false;
    while (aside) {
      let others = saidIn(aside[0]);
      // "(2 sticks / 8 oz)": beside a weight, the sticks say nothing more.
      if (system === 'metric' && others.some(other => unitOf(other.unit)?.kind === 'weight')) others = others.filter(other => !/^sticks?$/i.test(other.unit));
      if (!others.length || !others.every(other => unitOf(other.unit) && !maybeCelsius(other.unit))) break;
      const fluid = fluidOunces(others, system);
      poured ||= fluid.length > 0;
      figures.push(...others.filter(one => !fluid.includes(one)));
      left = left.slice(0, aside.index) + left.slice(aside.index + aside[0].length);
      aside = system === 'metric' ? patterns.later.exec(left) : null;
    }
    if (figures.length > 1) {
      chosen = preferred(figures, system);
      after = left + after.slice(itsOwn.length);
    }
    const own = chosen.low === low && chosen.unit === unit;
    const kept = factor === 1 && !converts(numberOf(chosen.low), chosen.unit, system);
    const converted = kept
      ? own ? said : `${chosen.low}${chosen.join && chosen.high ? `${chosen.join}${chosen.high}` : ''}${chosen.gap}${chosen.unit}`
      : (own ? mixed : null) ?? scaled(chosen.low, chosen.join, chosen.high, chosen.gap, chosen.unit, factor, system);
    if (converted === null) return line;
    // A weight the recipe gives was chosen above, and always beats an estimate.
    const given = figures.length > 1 && unitOf(chosen.unit)?.kind === 'weight';
    // An "oz" read as fluid ounces may still have been meant as a weight, so nothing is estimated over it.
    const weight = weights && !given && !poured && system === 'metric' && SPOONED.has(measureOf(unit))
      ? weighed(chosen, mixed === null ? null : matched, after, factor) : null;
    if (weights && (given || weight)) {
      // "2 cups + 2 Tablespoons" is one volume, all of it, in place of its first part.
      const parts: Said[] = mixed === null ? figures.slice(0, 1) : saidIn(matched);
      const volume = (all: Said[]) => all.flatMap(one => unitOf(one.unit)?.kind === 'volume' ? [numberOf(one.low) * unitOf(one.unit)!.size] : []);
      const own = volume(parts);
      const ml = [...own.length ? [own.reduce((sum, one) => sum + one, 0)] : [], ...volume(figures.slice(1))];
      weights.push({ said: weight?.said ?? converted, ml, given });
    }
    if (weight) after = weight.rest;
    // The full stop that ends the line is not part of the unit.
    amount = weight ? weight.said : !kept && said.endsWith('.') && !after.trim() ? `${converted}.` : converted;
    if (factor === 1 && !CONTAINER.test(unit)) after = scaleAgain(after, factor, system);
    context = lineContext(numberOf(low), unit, line, isEgg(after));
  } else if (factor === 1) {
    // Counted things stay exactly as written; only a package's size is converted.
    amount = whole.slice(lead.length);
    after = line.slice(whole.length);
  } else {
    const rest = line.slice(whole.length);
    if (HEAT_OR_TIME.test(rest) || !FOOD_WORD.test(rest)) return line;
    // "1 egg + 1 egg yolk": what is added is counted on its own, below.
    const [own, ...added] = rest.split(/(?=\s+(?:plus|\+)\s)/i);
    const { words, noun } = countedName(own);
    const egg = noun !== undefined && isEgg(words.slice(0, noun + 1).join(''));
    const [first, last] = [low, high ?? low].map(number => scaleAmount(numberOf(number), '', factor, 'written', egg));
    amount = high && !(egg && first.text === last.text) ? `${first.text}${join}${last.text}` : last.text;
    after = `${agreeName(own, last.value)}${added.join('')}`;
    context = { ...lineContext(numberOf(low), null, line, egg), beforeName: true };
  }
  // "plus 2 tbsp for dusting" is an amount of its own. It is split off before anything
  // grows, so that the "+" a grown amount is said with is not scaled again.
  const others = after.split(/(\s+plus\s+|\s+\+\s+)/i).map((part, index) => {
    if (index % 2) return part;
    if (index) {
      const sized = sizesIn(part, system);
      const added = scaleOpening(sized, factor, system, weights);
      return factor !== 1 && added === sized ? growAmounts(sized, factor, system, context!) : added;
    }
    const grown = sizesIn(factor === 1 ? part : growAmounts(part, factor, system, context!), system);
    // At the recipe's own size there is no context: the same test says whether the line is a food.
    const counted = context ? context.beforeName : !HEAT_OR_TIME.test(after) && FOOD_WORD.test(after);
    return counted ? weightsIn(grown, system, part) : grown;
  });
  return `${lead}${amount}${others.join('')}`;
}

/**
 * One ingredient line at `factor` times the recipe, in `system`. A line that cannot be read stays
 * as written. `estimate` also says cups and spoons as estimated weights, in metric.
 */
export function scaleLine(line: string, factor: number, system: System = 'written', estimate = false): string {
  if (factor === 1 && system === 'written') return noEighthCups(line);
  // At the recipe's own size, Imperial leaves such an amount as the recipe wrote it.
  const words = plain(line, factor !== 1 || system !== 'imperial');
  const said = sizesKept(words, rest => scaleOpening(rest, factor, system, estimate ? [] : undefined));
  return noEighthCups(said === words ? line : pinchSaid(said));
}

// "2 1/8 cups", "⅜ cup", "1/8 to 1/4 cup": an amount in cups, or a range of them.
const IN_CUPS = new RegExp(`(?<![\\d/.,])${QUANTITY}(\\s*)(cups?|c)(?![\\p{L}])\\.?`, 'giu');
const isEighth = (words?: string) => words !== undefined && Math.abs(numberOf(words) * 8 % 2 - 1) < 0.03;

/**
 * `text` with no eighth of a cup in it, which no measuring cup holds: "2⅛ cups" is
 * "2 cups + 2 tablespoons". Every other word and amount stays as it is.
 */
export function noEighthCups(text: string): string {
  const words = plain(text);
  const said = words.replace(IN_CUPS, (all, low, join, high, gap, unit) =>
    isEighth(low) || isEighth(high) ? scaled(low, join, high, gap, unit, 1, 'written') ?? all : all);
  return said === words ? text : said;
}

/** The grams for the amount that opens `line`, at `factor` times the recipe; null when there are none to say. */
export function lineWeight(line: string, factor: number): Weight | null {
  const weights: Weight[] = [];
  scaleOpening(plain(line), factor, 'metric', weights);
  return weights[0] ?? null;
}

// "2.5-inch piece, peeled": a reading has no "piece" unit, so the count's words are in the note.
const PIECE_NOTE = /^((?:(?:[\d./½¼¾]+[\s-]*(?:inch|cm)|\([^)]*\))\s+)?)pieces?(?![\p{L}-])\s*(?:[,;]\s*|$)/iu;

/** Where a note says the number counts pieces: the size, and the rest of the note. */
export function notedPieces(notes: string | null | undefined, quantity: number): { words: string; rest: string | null } | null {
  const found = PIECE_NOTE.exec(notes ?? '');
  return found && { words: `${found[1]}${agreeWord('piece', quantity)}`, rest: notes!.slice(found[0].length) || null };
}

// ---- what a number alone cannot say

// Salts, leavening, spices, chilies and herbs. A pepper or a clove counts only
// where it is the spice, not the vegetable or the garlic.
const SEASONING = new RegExp([
  String.raw`salts?\b`, String.raw`baking (?:soda|powder)`, 'bicarbonate', String.raw`\byeast\b`, 'cream of tartar',
  String.raw`(?<!\b(?:bell|green|red|yellow|orange|sweet|banana) )\bpepper\b(?! (?:jack|sauce))`, String.raw`\bpeppercorns?\b`, String.raw`\bpepper flakes\b`,
  String.raw`\b(?:chill?(?:i|ie|y)(?:e?s)?|chiles?|chipotles?|harissa|ras el hanout|asafo?etida|cayenne|ancho|jalape[nñ]os?|serranos?|habaneros?|gochugaru)\b`,
  String.raw`\b(?:allspice|anise|caraway|cardamom|celery seeds?|cinnamon|cumin|curry|fennel seeds?|fenugreek|five[- ]spice|garam masala|juniper|mace|nutmeg|paprika|saffron|sumac|turmeric|za'?atar|msg)\b`,
  String.raw`\b(?:garlic|onion|mustard|ginger) (?:powder|granules|salt|flakes)\b`, String.raw`\b(?:ground|whole) (?:cloves|ginger|coriander|mustard)\b`, String.raw`\bdry mustard\b`, String.raw`\bcoriander seeds?\b`,
  String.raw`\b(?:basil|bay (?:leaf|leaves)|chives|cilantro|coriander|dill|herbs?|herbes de provence|lavender|marjoram|mint|oregano|parsley|rosemary|sage|tarragon|thyme)\b`,
  String.raw`\b(?:seasoning|spices?|old bay|bouillon|stock (?:powder|cubes?))\b`,
  String.raw`\b(?:dried ginger|(?:fish|soy) sauce)\b`,
].join('|'), 'i');

/** Past twice the recipe, salt, spices and leavening do not simply multiply. */
export function seasonNote(name: string, factor: number): string | null {
  return factor > 2 + EPSILON && SEASONING.test(name) ? 'season to taste' : null;
}

/** The seasonings a step names that have been more than doubled, whether or not an amount was placed there. */
export function stepSeasonings(ingredients: string, instruction: string, factor: number): string[] {
  const named = ingredients.split('\n').filter(line => seasonNote(line, factor))
    .flatMap(line => line.match(new RegExp(SEASONING.source, 'gi'))!.map(word => word.toLowerCase()));
  return [...new Set(named)].filter(word => new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'iu').test(instruction));
}

// The same range or amount again after a slash: "1-1.25kg/2lb 4oz-2lb 12oz".
const SAID_AGAIN = new RegExp(`^\\s*\\/\\s*(?:(?:about|approx\\.?)\\s+)?(?:${NUMBER}(?:\\s*(?:${UNIT_WORDS})(?![\\p{L}])\\.?(?:\\s*${NUMBER}\\s*(?:${UNIT_WORDS})(?![\\p{L}])\\.?)?)?\\s*(?:-|–|to)\\s*)?${SIDE}(?=\\s*(?:$|[,;(]))`, 'iu');

// "1-2 cups", "range 1-2 cups", "range of 1 cup to 2 cups".
const NOTE_RANGE = new RegExp(`^\\s*(?:range\\b[\\s:]*(?:of\\s+)?)?(${NUMBER})(?:\\s*(?:${UNIT_WORDS})(?![\\p{L}])\\.?(?=\\s*(?:-|–|to\\b|or\\b)))?(\\s*(?:-|–|to|or)\\s*)(${NUMBER})(\\s*)(?:(${UNIT_WORDS})(?![\\p{L}])\\.?)?`, 'iu');

/**
 * A reading keeps the low end of "1–2 cups" as its quantity and the range in its
 * note. That note's range, scaled, and whatever else the note says; null when the
 * note is no such range.
 */
export function noteRange(notes: string, quantity: number, unit: string | null, factor: number, system: System = 'written', egg = false, atOwnSize = false): { amount: string; rest: string | null } | null {
  const found = NOTE_RANGE.exec(plain(notes));
  if (!found) return null;
  const [whole, low, join, high, gap, written = ''] = found;
  const same = written ? (measureOf(written) ?? PIECE.get(written.toLowerCase())) === (measureOf(unit ?? '') ?? PIECE.get((unit ?? '').toLowerCase())) : true;
  if (!same || Math.abs(numberOf(low) - quantity) > 0.01) return null;
  // "4–6-oz. each" is the size of one: a hyphen ties the range to its unit.
  if (factor !== 1 && /^-\s*\p{L}/u.test(plain(notes).slice(whole.length))) return null;
  // A length is no amount of the thing: "2-3 inches long".
  if (/^\s*-?\s*(?:inch(?:es)?|in\.|cm|mm|centimet(?:er|re)s?)(?![\p{L}])/iu.test(plain(notes).slice(whole.length))) return null;
  const asWritten = factor === 1 && (system === 'written' || !converts(numberOf(low), written || unit, system));
  if (asWritten) {
    // Where nothing converts, a range is moved only where nothing else is said of it: "2-3 inches long" is no amount.
    const own = unit ? String.raw`(?:\s*${unit}s?)?` : '';
    if (!atOwnSize || !new RegExp(`^${own}\\s*(?:$|[,;/])`, 'i').test(plain(notes).slice(whole.length))) return null;
  }
  // At the recipe's own size a unit the note names stays that unit: "6 to 9 tablespoons" is not made cups.
  const amount = asWritten && written ? `${servingsText(numberOf(low))}${join}${servingsText(numberOf(high))} ${written}`
    : scaled(low, join, high, gap || ' ', written || unit || '', factor, system, egg);
  // Where a system is chosen, the range is said once; a slash left in front says nothing.
  const after = plain(notes).slice(whole.length);
  const rest = (system === 'written' ? after : after.replace(SAID_AGAIN, '')).replace(/^[\s,;/]+/, '');
  return amount === null ? null : { amount: amount.trim(), rest: rest || null };
}

// What the screen names as not scaled when the recipe mentions it.
const ADJECTIVES = String.raw`(?:(?:baking|glass|ovenproof|oven-safe|casserole|mixing|heavy(?:-bottomed)?|sauce|measuring|bundt|tube|ring|loaf|cake|muffin|pie|tart|springform|roasting|gratin|souffl[eé]|dutch|cast[- ]iron|non-?stick|deep|large|small|medium|square|round)[\s-]+){0,3}`;
const PANS = String.raw`sauce ?pan|pan|pot|dish|skillet|casserole|tin|mou?ld|bundt|oven`;
const NOT_A_VESSEL = String.raw`(?![\p{L}])(?!\s+(?:juices?|drippings?|liquid|liquor|roast|sauce|sugar))`;
const CAPACITY = new RegExp(`${NUMBER}[\\s-]*(?:cups?|c|quarts?|qt|litres?|liters?|l)[\\s-]+${ADJECTIVES}(?:${PANS})s?${NOT_A_VESSEL}`, 'iu');
const HEATING = String.raw`\b(?:bak(?:e[ds]?|ing)|roast(?:ed|ing)?|oven|(?:pre)?heat(?:ed|ing)?|proof(?:ing)?|cook(?:ed|ing)?|temperature)\b[^.;]*\b(?:at|to)\s+(?:about\s+)?`;

const UNSCALED: [string, RegExp][] = [
  ['pan size', new RegExp(String.raw`\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+|\d[- ]?(?:inch|cm)\b|\b(?:loaf|baking|cake|muffin|sheet|pie|springform) (?:pan|tin|dish|sheet)\b|${CAPACITY.source}`, 'iu')],
  ['oven temperature', new RegExp(String.raw`\d\s*°|\bdegrees\b|\b[1-5]\d\d\s?[FCfc]\b|\bgas mark\b|${HEATING}\d+\s*[cf]\b`, 'i')],
  ['cooking time', /(?:\d|\ban?\b|half an)\s*(?:-\s*)?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h)\b|\bovernight\b/i],
];

/** What the words mention that scaling leaves alone, said in one sentence; null at the original size. */
export function unchangedNote(text: string, factor: number): string | null {
  if (factor === 1) return null;
  const named = UNSCALED.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (!named.length) return null;
  const said = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  return `${said[0].toUpperCase()}${said.slice(1)} ${named.length > 1 ? 'were' : 'was'} not changed.`;
}

const DOZEN_WORDS: Record<string, number> = { 'half a': 0.5, a: 1, one: 1, two: 2, three: 3 };
const DOZENS = new RegExp(`(?:(${NUMBER})|\\b(half a|a|one|two|three))\\s*dozen\\b`, 'i');

// A count said in words, "four" or "twenty-four". "a few", "a couple" and "one hundred" are none.
const UNITS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
// The longest first, so that "fourteen" is not read as "four".
// The "one" of "all-in-one" is part of a word, while the "six" of "four-six" ends a range.
export const SPOKEN_NUMBER = String.raw`(?<![\p{L}])(?<!(?<!\b(?:${[...UNITS, ...TENS].join('|')}))(?<=\p{L})-)(?:(?:${TENS.join('|')})(?:[- ](?:${UNITS.slice(0, 9).join('|')}))?|${[...UNITS].reverse().join('|')})(?![\p{L}])(?!\s+(?:hundred|thousand))(?:\s+and\s+a\s+half(?![\p{L}]))?`;
const SPOKEN_NUMBERS = new RegExp(SPOKEN_NUMBER, 'giu');
const spokenValue = (said: string) => said.toLowerCase().split(/\s+and\s+a\s+/)[0].split(/[- ]/).reduce((sum, word) => sum + (TENS.includes(word) ? (TENS.indexOf(word) + 2) * 10 : UNITS.indexOf(word) + 1), /half$/i.test(said) ? 0.5 : 0);
// "dozen" after a number, or after the range it opens, whose upper end the dozens count.
const DOZEN_AFTER = new RegExp(String.raw`^(?:\s*(?:-|–|—|to|or)\s*(\d+|${SPOKEN_NUMBER}))?\s*dozen\b`, 'iu');
// The people it serves, said right after the word for it.
const SERVES_BEFORE = /\b(?:serves|feeds|serving|servings(?=\s*:))\b\s*:?\s*(?:(?:about|approx\.?|approximately|around|roughly)\s+)?$/i;

/** The number the digits give, with "a dozen" and the like, which were read before other words were. */
function countedInDigits(words: string): number | null {
  const found = DOZENS.exec(words) ?? new RegExp(NUMBER).exec(words);
  if (!found || SIZE.test(words.slice(found.index + found[0].length))) return null;
  // "-4" is no number of servings, and neither is "1/0".
  if (/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/.test(words.slice(0, found.index))) return null;
  const [, count, named] = found.length > 1 ? found : [];
  return found.length > 1 ? (count ? numberOf(count) : DOZEN_WORDS[named.toLowerCase()]) * 12 : numberOf(found[0]);
}

const inRange = (made: number | null) => made !== null && made >= 0.5 && made <= 1000 ? made : null;

/**
 * The number said in words that the recipe goes by, and where it stands in `words`; null where it
 * goes by its digits or gives none. The digits come first, so a number in words counts only where
 * they give no number, or where it stands right after "serves" with a digit further on.
 */
export function spokenYield(words: string): { made: number; index: number; end: number } | null {
  const said = [...words.matchAll(SPOKEN_NUMBERS)];
  const digit = words.search(/[\d¼½¾⅓⅔⅛⅜⅝⅞]/);
  const served = said.find(one => SERVES_BEFORE.test(words.slice(0, one.index)));
  if (served && served.index < digit) return spokenAt(words, served);
  const today = inRange(countedInDigits(plain(words)));
  const first = said[0] ? spokenAt(words, said[0]) : null;
  // With no digit a number already read, "two to three dozen", is still placed here, as a whole.
  if (today !== null) return digit < 0 && first?.made === today ? first : null;
  // A size before it, "a two-layer cake, serves eight", stops neither of these.
  return first || (served ? spokenAt(words, served) : null);
}

/** The count that the spoken number at `found` gives. */
function spokenAt(words: string, found: RegExpExecArray): { made: number; index: number; end: number } | null {
  const after = words.slice(found.index + found[0].length);
  const dozen = DOZEN_AFTER.exec(after);
  const upper = dozen?.[1];
  // "two-layer" is a size, as "2-layer" is, and "four-six" a range.
  if (!dozen && SIZE.test(after.replace(SPOKEN_NUMBERS, one => String(spokenValue(one))))) return null;
  const made = inRange((upper ? Number(upper) || spokenValue(upper) : spokenValue(found[0])) * (dozen ? 12 : 1));
  return made === null ? null : { made, index: found.index, end: found.index + found[0].length + (dozen?.[0].length ?? 0) };
}

/**
 * How many the recipe says it makes, as a number; null when it gives none, or
 * only the size of a pan.
 */
export function servingsOf(content: { kind: 'linked'; baseServings: number } | { kind: 'written'; yield?: string | null }): number | null {
  if (content.kind === 'linked') return content.baseServings;
  const words = content.yield ?? '';
  return spokenYield(words)?.made ?? inRange(countedInDigits(plain(words)));
}

// ---- a mixed amount that a reading has to say as one

/** The one amount of a line that opens with a mixed one, "2 cups + 2 tablespoons", in its first measure. */
export type Mixed = { quantity: number; unit: string; parts: { number: number; measure: string }[] };

export function mixedOpening(line: string): Mixed | null {
  const text = plain(line);
  const found = LINE.exec(text);
  if (!found || found[4]) return null;
  AT_AMOUNT.lastIndex = found[1].length;
  const measured = AT_AMOUNT.exec(text);
  const parts = measured && mixedParts(measured[0]);
  // "… to 3 tablespoons" makes it a range, which is not one amount.
  if (!parts || /^\s*(?:-|–|to\b)\s*[\d½¼¾⅓⅔⅛⅜⅝⅞]/i.test(text.slice(found[1].length + measured![0].length))) return null;
  const quantity = parts.reduce((sum, { number, size }) => sum + number * size![1], 0) / parts[0].size![1];
  return tooBig(quantity) ? null : { quantity, unit: parts[0].measure, parts };
}

const JOIN = String.raw`(?:\+|&|plus(?!\p{L})|and(?!\p{L}))`;
const SAID_PART = String.raw`${NUMBER}\s*(?:${UNIT_WORDS})(?![\p{L}])\.?(?:\s+more(?!\p{L}))?`;
const OPENS = new RegExp(String.raw`^(\(?\s*)((?:${JOIN}\s*)?${SAID_PART}(?:\s*(?:${JOIN}\s*)?${SAID_PART})*(?:\s*${JOIN})?)\s*`, 'iu');
const ENDS = new RegExp(String.raw`\s*((?:${JOIN}\s*${SAID_PART}\s*)+)(\)?)$`, 'iu');

/** `words` without the parts of `mixed` said again at their start or, after "plus" or the like, at their end. */
export function withoutParts(words: string, { parts }: Mixed): string | null {
  const known = (run: string) => [...run.matchAll(PART)].every(([, number, unit]) =>
    parts.some(part => part.measure === measureOf(unit) && Math.abs(part.number - numberOf(number)) < EPSILON));
  const cut = words.split(new RegExp(`(${NOTE_BREAK}\\s*)`)).map((piece, index) => {
    if (index % 2) return piece;
    let left = piece.trim();
    const opening = OPENS.exec(left);
    // "2 tablespoons for dusting" is a use of its own, not the amount said again.
    if (opening && known(opening[2]) && (new RegExp(`^${JOIN}`, 'iu').test(opening[2]) || /^(?:$|[()])/.test(left.slice(opening[0].length)))) {
      const rest = left.slice(opening[0].length);
      left = rest.startsWith(')') ? rest.slice(1).trim() : opening[1] + rest;
    }
    const ending = ENDS.exec(left);
    if (ending && known(ending[1])) left = left.slice(0, ending.index) + ending[2];
    return left.replace(/^\(([^()]*)\)$/, '$1').trim();
  });
  return cut.join('').replace(/^[\s,;]+|[\s,;]+$/g, '').replace(/([,;]\s*){2,}/g, '$1') || null;
}

// ---- the place of the amount a line opens with, for one a person corrects

const GLYPH = '½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘';
// A number as a line may open with it: "1 1/2", "1 and a half", "two", "half a", "a".
const ANY_NUMBER = String.raw`(?:${NUMBER}(?:\s+and\s+(?:a\s+(?:half|quarter)(?![\p{L}])|(?=[${GLYPH}]|\d+\/)${NUMBER}))?|${SPOKEN_NUMBER}|(?:half(?:\s+an?)?|an?)(?![\p{L}]))`;
const LEAD = String.raw`^[^\p{L}\p{N}${GLYPH}(]*(?:(?:about|approx\.?|approximately|roughly|around)\s+)?`;
// What may stand between a count and its unit and is no part of either: "(14 oz)", "heaping", "x 400 g".
const BETWEEN = String.raw`(?:(?:\s*[x×])?(?:\s*\([^)]*\)|\s*(?:heaping|heaped|scant|rounded|level|packed|generous|good|large|small|medium|big)(?![\p{L}])|\s*\d+(?:\.\d+)?[\s-]?(?:${SIZE_UNITS})(?![\p{L}])\.?(?=\s)))*`;

/**
 * Where the amount that opens `line` stands, all of it: a range, "1 lb 4 oz", "1 cup plus 2 tbsp".
 * `unit` is the reading's, and its word is part of the amount; with none, only the number is. `between`
 * is what stands inside it and stays. With no amount at the start, the place in the line of the
 * figure that is `quantity`, and null where there is none.
 */
export function amountSpan(line: string, quantity: number | null, unit: string | null): { start: number; end: number; between: string; numberOnly: boolean } | null {
  // One character for one, so that places in `text` are places in `line`.
  const text = line.replace(/⁄/g, '/').replace(/[–—−]/g, '-');
  const named = unit ? `(?:${UNIT_WORDS}|${unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:e?s)?|${PIECE.get(unit) ?? unit}|${PIECES.get(unit) ?? unit})(?![\\p{L}])\\.?` : null;
  const range = String.raw`(?:\s*(?:-|to(?![\p{L}])|or(?![\p{L}]))\s*${ANY_NUMBER})?`;
  const measured = named ? `(?:(${BETWEEN})(\\s*-?\\s*)(${named}))?` : '';
  const opening = new RegExp(`(${LEAD})(${ANY_NUMBER}${range})${measured}`, 'iu').exec(text);
  // "1-pound bag", "8 oz can": the number is the size of the container, and no count of it.
  const size = opening && unit && /^(?:cans?|tins?|packages?|packets?|packs?|jars?|bottles?|bags?|box|boxes|blocks?)$/i.test(unit)
    && new RegExp(`^[\\s-]*(?:${SIZE_UNITS})(?![\\p{L}])`, 'iu').test(text.slice(opening[1].length + opening[2].length));
  if (size) return { start: opening[1].length, end: opening[1].length, between: '', numberOnly: true };
  if (opening) {
    const [all, lead, , between = '', , said] = opening;
    let end = all.length;
    const kind = unitOf(said)?.kind;
    const more = new RegExp(String.raw`(?:\s*[+&-]\s*|\s+(?:plus|and|to|or)\s+|\s+)${ANY_NUMBER}\s*(${UNIT_WORDS})(?![\p{L}])\.?(?!\s*(?:for|to)\b)`, 'iuy');
    for (more.lastIndex = end; kind;) {
      const next = more.exec(text);
      if (!next || unitOf(next[1])?.kind !== kind) break;
      end = more.lastIndex;
    }
    // "3 garlic cloves" says its unit further on, so only the number is replaced.
    return { start: lead.length, end, between, numberOnly: !said && Boolean(named) && new RegExp(`(?<![\\p{L}])${named}`, 'iu').test(text.slice(end)) };
  }
  // A line whose amount was emptied opens with the unit it kept: "cup flour".
  const bare = quantity === null && named ? new RegExp(`(${LEAD})(${named})`, 'iu').exec(text) : null;
  if (bare) return { start: bare[1].length, end: bare[0].length, between: '', numberOnly: false };
  // "Juice of 1 lemon": the figure is further in.
  for (const found of text.matchAll(new RegExp(`(?<![\\p{L}\\d./])(${NUMBER})${measured}`, 'giu'))) {
    if (quantity !== null && Math.abs(numberOf(found[1]) - quantity) < 0.01) {
      return { start: found.index, end: found.index + found[0].length, between: found[2] ?? '', numberOnly: !found[4] };
    }
  }
  return null;
}
