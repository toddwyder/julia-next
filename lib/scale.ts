// Scaling a recipe to another number of servings, for display only: nothing here
// is ever stored. At the original size (factor 1) every text comes back as written.
//
// US customary kitchen measures, from NIST Handbook 44, Appendix C, "General
// Tables of Units of Measurement", units of liquid measure and cooking
// equivalents (https://www.nist.gov/pml/owm/publications/nist-handbooks):
// 3 tsp = 1 Tbsp, 16 Tbsp = 1 cup (so 4 Tbsp = ¼ cup), 2 cups = 1 pint,
// 2 pints = 1 quart, and 16 oz = 1 lb (avoirdupois weight).
//
// The owner's rules: cups stay cups at any size, so nothing steps up to pints,
// quarts or gallons; and an amount no single measure holds is said in two.

import { pluralizeName } from './recipe-reading/pluralize.js';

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

// Words that count pieces of a thing, and so agree with the number.
const PIECES = new Map(Object.entries({ clove: 'cloves', can: 'cans', tin: 'tins', pinch: 'pinches', dash: 'dashes', slice: 'slices', stick: 'sticks', sprig: 'sprigs', rib: 'ribs', stalk: 'stalks', head: 'heads', bunch: 'bunches', packet: 'packets', package: 'packages', gram: 'grams' }));
const PIECE = new Map([...PIECES].flatMap(([one, many]) => [[one, one], [many, one]]));

const EPSILON = 1e-9;
const EIGHTHS = [0, 1 / 8, 1 / 4, 1 / 2, 3 / 4, 1];
const CUP_PARTS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
const HALVES = [0, 1 / 2, 1];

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
  const rounded = nearest(ounces, HALVES);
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

// A capital C is Celsius, never a cup.
export const measureOf = (unit: string) => (unit === 'C' ? undefined : MEASURES.get(unit.toLowerCase().replace(/\.$/, '')));

/** `quantity` of `unit` (null or '' for a counted thing), times `factor`, as a kitchen can measure it. */
export function scaleAmount(quantity: number, unit: string | null, factor: number): Amount {
  const given = unit === 'each' ? '' : unit ?? '';
  const value = quantity * factor;
  const measure = measureOf(given);
  if (measure) return converted(value, measure, SHORT.test(given.replace(/\.$/, '')));
  const rounded = nearest(value, HALVES);
  const one = PIECE.get(given.toLowerCase());
  const label = one ? (rounded > 1 ? PIECES.get(one)! : one) : given;
  return { value: rounded, unit: label, text: `${numberText(rounded)}${label ? ` ${label}` : ''}` };
}

// ---- amounts inside written words

const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘]|\d+\/\d+|\d{1,3}(?:,\d{3})+|\d*\.\d+|\d+|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])`;
const QUANTITY = String.raw`(${NUMBER})(?:(\s*(?:-|–|to|or)\s*)(${NUMBER}))?`;
const UNIT_WORDS = String.raw`fl\.?\s?oz|${[...MEASURES.keys()].sort((a, b) => b.length - a.length).join('|')}|milliliters?|millilitres?|ml|kilograms?|kg|grams?|g|litres?|liters?|l|cloves?|cans?|sticks?`;
const UNIT = String.raw`(${UNIT_WORDS})(?![\p{L}])\.?`;
// More of the same amount: "1 lb 4 oz", "1 cup plus 2 tbsp".
const MORE = String.raw`(?:(?:\s*\+\s*|\s+(?:plus|and)\s+|\s+)${NUMBER}\s*(?:${UNIT_WORDS})(?![\p{L}])\.?)`;
// A number that is the size of something, not an amount of it: "9-inch", "9x13".
const SIZE = /^\s*(?:-\s*\p{L}|x\s*\d+(?![\d.]|\s*(?:g|kg|ml|l|oz|lb)\b)|×|(?:inch|in\b|cm\b|°))/u;
const MEASURED = new RegExp(`(?<![\\p{L}\\d/.,])${QUANTITY}(\\s*)${UNIT}(${MORE}*)`, 'giu');
const MIXED = new RegExp(`^${NUMBER}\\s*(?:${UNIT_WORDS})(?![\\p{L}])\\.?${MORE}+`, 'iu');
const PART = new RegExp(`(${NUMBER})\\s*(${UNIT_WORDS})(?![\\p{L}])`, 'giu');

// Fraction slashes, minus signs and "1-1/2" written the one way the rest reads.
const plain = (text: string) => text
  .replace(/\u2044/g, '/')
  .replace(/(?<=[\d½¼¾⅓⅔⅛⅜⅝⅞]\s*)\u2212(?=\s*[\d½¼¾⅓⅔⅛⅜⅝⅞])/g, '-')
  .replace(/(?<![\d/.])(\d+)-(?=[1-7]\/[2-8](?!\d))/g, '$1 ')
  // "1,5 tsp" is one and a half; "1,000" is a thousand.
  .replace(new RegExp(`(?<![\\d.,])(\\d+),(\\d{1,2})(?=\\s*(?:${UNIT_WORDS})(?![\\p{L}]))`, 'giu'), '$1.$2');

// Past this, a number is nothing anyone cooks with, and it is left as written.
export const LIMIT = 100_000;
export const tooBig = (value: number) => !(value <= LIMIT);

const VULGAR: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅙': 1 / 6, '⅚': 5 / 6, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5 };

function numberOf(words: string): number {
  return words.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])/, ' $1').trim().split(/\s+/).reduce((total, part) => {
    if (part in VULGAR) return total + VULGAR[part];
    const [top, bottom] = part.split('/');
    return total + Number(top) / Number(bottom ?? 1);
  }, 0);
}

/** One "quantity unit", or a range of them, scaled: each end is said by the same unit rules. */
function scaled(low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, factor: number): string | null {
  const numbers = [low, high ?? low].map(numberOf);
  if (numbers.some(number => tooBig(number * factor))) return null;
  // "250g" stays closed up; a converted measure is written with a space.
  const closed = !gap && !measureOf(unit);
  const [first, last] = numbers.sort((a, b) => a - b).map(number => {
    const amount = scaleAmount(number, unit, factor);
    return closed ? { ...amount, text: `${numberText(amount.value)}${amount.unit}` } : amount;
  });
  if (!high) return first.text;
  // One unit after both ends where one holds both: "2-4 cups", but "1 lb–1 lb 4 oz".
  const simple = (end: Amount) => closed || end.text === `${numberText(end.value)}${end.unit ? ` ${end.unit}` : ''}`;
  const kind = (end: Amount) => measureOf(end.unit) ?? PIECE.get(end.unit) ?? end.unit;
  if (simple(first) && simple(last) && kind(first) === kind(last)) return `${numberText(first.value)}${join}${last.text}`;
  return `${first.text}${/[-–]/.test(join!) ? '–' : join}${last.text}`;
}

// The size of each kind of measure, in the smallest of its kind.
const SIZES: Partial<Record<Measure, ['volume' | 'weight', number]>> = {
  teaspoon: ['volume', 1], tablespoon: ['volume', 3], cup: ['volume', 48], pint: ['volume', 96], quart: ['volume', 192],
  ounce: ['weight', 1], pound: ['weight', 16],
};

/** A mixed amount such as "1 lb 4 oz" as one total, or null when its parts are not one amount. */
function together(amount: string, factor: number): string | null {
  const parts = [...amount.matchAll(PART)].map(([, number, unit]) => ({ number: numberOf(number), unit, size: SIZES[measureOf(unit)!] }));
  // Each part a smaller measure of the same kind as the one before.
  const one = parts.length > 1 && parts.every(({ number, size }, i) => !tooBig(number * factor) && size
    && (i === 0 || size[0] === parts[i - 1].size![0] && size[1] < parts[i - 1].size![1]));
  if (!one) return null;
  const total = parts.reduce((sum, { number, size }) => sum + number * size![1], 0) * factor;
  return converted(total, parts[0].size![0] === 'volume' ? 'teaspoon' : 'ounce', SHORT.test(parts[0].unit)).text;
}

// A measure that is per item, or that is the size of a tool or a vessel, does not
// grow with the recipe. The vessel must follow the measure itself: "1 cup water to
// the bowl" is an ingredient, and so are "pan juices".
const PER_ITEM = /^\s*(?:(?:of\s+)?[\p{L}-]+\s+){0,3}?(?:per|each|for each|at a time)(?![\p{L}])/iu;
const ADJECTIVES = String.raw`(?:(?:baking|glass|ovenproof|oven-safe|casserole|mixing|heavy(?:-bottomed)?|sauce|measuring|bundt|tube|ring|loaf|cake|muffin|pie|tart|springform|roasting|gratin|souffl[eé]|dutch|cast[- ]iron|non-?stick|deep|large|small|medium|square|round)[\s-]+){0,3}`;
const PANS = String.raw`sauce ?pan|pan|pot|dish|skillet|casserole|tin|mou?ld|bundt|oven`;
const NOT_A_VESSEL = String.raw`(?![\p{L}])(?!\s+(?:juices?|drippings?|liquid|liquor|roast|sauce|sugar))`;
const VESSEL = new RegExp(`^[\\s-]*${ADJECTIVES}(?:measure|scoop|ladle|ramekin|bowl|jar|blender|container|${PANS})s?${NOT_A_VESSEL}`, 'iu');
// Only a volume is the size of a vessel: "400 g tin tomatoes" is that much tomato.
const WEIGHT = /^(?:g|grams?|kg|kilograms?|oz|ounces?|lbs?|pounds?)$/i;
const CAPACITY = new RegExp(`${NUMBER}[\\s-]*(?:cups?|c|quarts?|qt|litres?|liters?|l)[\\s-]+${ADJECTIVES}(?:${PANS})s?${NOT_A_VESSEL}`, 'iu');

const HEATING = String.raw`\b(?:bak(?:e[ds]?|ing)|roast(?:ed|ing)?|oven|(?:pre)?heat(?:ed|ing)?|proof(?:ing)?|cook(?:ed|ing)?|temperature)\b[^.;]*\b(?:at|to)\s+(?:about\s+)?`;

// A bare lowercase "c" is as often Celsius as cups, so it is cups only before a
// food, under 100, and with no word of heat or cold around it. A capital C is
// always Celsius. When in doubt, the amount is left as written.
const HEAT_OR_COLD = /\b(?:cool(?:ed|ing|s)?|chill(?:ed|ing|s)?|proof(?:ed|ing|s)?|bak(?:e|ed|es)|baking(?!\s+(?:soda|powder))|roast\w*|(?:pre)?heat(?:ed|ing|s)?|oven|degrees?|temperature|fridge|refrigerat\w*|freez\w*)\b/i;
const FOOD_ADJECTIVES = 'all[- ]purpose|plain|self[- ]raising|bread|cake|whole[- ]wheat|whole|brown|white|granulated|powdered|packed|heavy|whipping|sour|skim|chicken|beef|vegetable|olive|hot|warm|cold|shredded|grated|chopped|diced|sliced|cooked|uncooked|rolled|dark|unsalted|salted|melted|softened|fresh|frozen|dried|ground|basmati|jasmine|coconut|almond|maple|tomato|lemon|orange|apple|peanut|semi-?sweet|boiling|lukewarm|firmly|sifted';
const FOODS = 'flour|sugar|water|milk|buttermilk|stock|broth|rice|oil|butter|cream|yogurt|yoghurt|oats?|juice|cheese|honey|syrup|wine|vinegar|sauce|beans?|lentils?|peas|nuts|walnuts|pecans|almonds|chips|raisins|cranberries|berries|tomatoes|onions?|carrots?|celery|spinach|mushrooms|corn|pasta|quinoa|couscous|breadcrumbs|crumbs|cocoa|mayonnaise|salsa|pumpkin|apples?|bananas?|coconut|mix|shortening|lard|molasses|cider|beer|coffee|tea|chocolate|sprouts|greens|basil|parsley|cilantro|herbs|chicken|vegetables|fruit|zucchini|potatoes|squash|kale|cabbage|cauliflower|broccoli|peppers|olives|granola|cornmeal|semolina|starch|half-and-half';
const BEFORE_FOOD = new RegExp(`^\\.?\\s+(?:of\\s+)?(?:(?:${FOOD_ADJECTIVES})[\\s-]+){0,3}(?:${FOODS})(?![\\p{L}])`, 'iu');

function notCups(number: string, unit: string, before: string, after: string): boolean {
  if (unit === 'C') return true;
  if (unit !== 'c') return false;
  const sentence = `${before.split(/[!?;]|\.\s+(?=\p{Lu})/u).at(-1)} ${after.split(/[!?;]|(?<!^)\.(?:\s|$)/)[0]}`;
  return numberOf(number) >= 100 || !BEFORE_FOOD.test(after) || HEAT_OR_COLD.test(sentence);
}

type Keep = (before: string, after: string, unit: string) => boolean;

/** One measured match as said at `factor` times the recipe; the words as written where it is not to change. */
function sayMeasured(found: string[], before: string, after: string, factor: number, keep: Keep = () => false): string {
  const [whole, low, join, high, gap, unit, more] = found as (string | undefined)[] as string[];
  const mixed = !high && more ? together(whole, factor) : null;
  const tail = mixed === null ? more : '';
  const said = mixed === null ? whole.slice(0, whole.length - more.length) : whole;
  // The full stop of a sentence, or of a spelled-out word, is not part of the unit.
  const stop = said.endsWith('.') && (!SHORT.test(unit) || /^\s*$|^\s+\p{Lu}/u.test(after)) ? '.' : '';
  const rest = tail && scaleMeasured(tail, factor, keep);
  if (notCups(high || low, unit, before, after) || !WEIGHT.test(unit) && !tail && VESSEL.test(after) || keep(before, after, unit)) return whole;
  const amount = mixed ?? scaled(low, join || undefined, high || undefined, gap, unit, factor);
  return amount === null ? whole : `${amount}${stop}${rest}`;
}

function scaleMeasured(text: string, factor: number, keep?: Keep): string {
  return text.replace(MEASURED, (...match) => {
    const whole = match[0] as string;
    const at = match.at(-2) as number;
    return sayMeasured(match.slice(0, -2) as string[], text.slice(0, at), text.slice(at + whole.length), factor, keep);
  });
}

/** `word` as said of `quantity` of the thing: "egg" and "eggs". */
export function agreeWord(word: string, quantity: number): string {
  const piece = PIECE.get(word.toLowerCase());
  if (piece) return quantity > 1 ? PIECES.get(piece)! : piece;
  const singular = [word.replace(/ies$/, 'y'), word.replace(/es$/, ''), word.replace(/s$/, '')]
    .find(one => one !== word && pluralizeName(one, 2) === word) ?? word;
  return quantity > 1 ? pluralizeName(singular, quantity) : singular;
}

// The ingredient's own name in the rest of a counted line: what comes before any
// note, without a package size such as "(14 oz)".
const NAMED = /^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)$/u;

function agreeName(rest: string, quantity: number): string {
  const [, size, name, note] = NAMED.exec(rest)!;
  const words = name.split(/(\s+)/);
  const filled = words.flatMap((word, index) => word.trim() ? [index] : []);
  if (!filled.length) return rest;
  const stop = filled.findIndex(index => /^(?:of|or|and|for|to|plus|at|in)$/i.test(words[index]));
  const at = filled.find(index => PIECE.has(words[index].toLowerCase())) ?? filled[(stop > 0 ? stop : filled.length) - 1];
  words[at] = agreeWord(words[at], quantity);
  return `${size}${words.join('')}${note}`;
}

const LINE = new RegExp(`^((?:\\([^)]*\\)|[^\\p{L}\\p{N}½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘.(])*(?:(?:zest|juice)(?:\\s+and\\s+(?:zest|juice))?\\s+of\\s+)?)${QUANTITY}`, 'iu');
const LEADING_UNIT = new RegExp(`^\\s*${UNIT}`, 'iu');
const AT_AMOUNT = new RegExp(`${QUANTITY}(\\s*)${UNIT}(${MORE}*)`, 'iuy');
// A number that is a temperature or a time, not a count.
const HEAT_OR_TIME = /^\s*(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?)(?![\p{L}]))/u;
// A counted line's unit, after any package size: "2 (14 oz) cans".
const PIECE_WORD = new RegExp(`^(?:\\s*\\([^)]*\\))?\\s*(dozen|${[...PIECE.keys()].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}-])\\.?`, 'iu');

export type Leading = {
  lead: string;
  /** The amount at the start of the line, at `factor` times the recipe: "2¼ cups", "4 cans", "2-4". */
  amount: string;
  /** How many of a counted thing that is, or null for a measure. */
  count: number | null;
  /** The line after the amount, as written. */
  rest: string;
  /** The whole line as the ingredient list shows it. */
  line: string;
};

/**
 * The one reading of the amount an ingredient line opens with. The ingredient
 * list shows `line` and cook mode shows `amount`, so the two cannot differ. Null
 * where the line opens with no amount that scales.
 */
export function leadingAmount(written: string, factor: number): Leading | null {
  const line = plain(written);
  const found = LINE.exec(line);
  if (!found) return null;
  const [whole, lead, low, join, high] = found;
  const rest = line.slice(whole.length);
  const numbers = [low, high ?? low].map(numberOf);
  if (SIZE.test(rest) || numbers.some(number => tooBig(number * factor))) return null;
  const unit = LEADING_UNIT.exec(rest);
  if (unit) {
    if (notCups(high ?? low, unit[1], lead, rest.slice(unit[0].length - (unit[0].endsWith('.') ? 1 : 0)))) return null;
    AT_AMOUNT.lastIndex = lead.length;
    const measured = AT_AMOUNT.exec(line)!;
    const after = line.slice(lead.length + measured[0].length);
    const written = measured[0].replace(after.trim() ? /\.$/ : /(?!)/, '');
    const amount = factor === 1 ? written : sayMeasured(measured.map(part => part ?? ''), lead, after, factor).replace(after.trim() ? /\.$/ : /(?!)/, '');
    return { lead, amount, count: null, rest: after, line: `${lead}${amount}${factor === 1 ? after : scaleMeasured(after, factor)}` };
  }
  if (HEAT_OR_TIME.test(rest)) return null;
  const last = scaleAmount(numberOf(high ?? low), '', factor);
  const count = factor === 1 ? line.slice(lead.length, whole.length) : high ? `${scaleAmount(numberOf(low), '', factor).text}${join}${last.text}` : last.text;
  const piece = PIECE_WORD.exec(rest);
  const word = piece && (factor === 1 || /^dozen$/i.test(piece[1]) ? piece[1] : agreeWord(piece[1], last.value));
  return {
    lead,
    amount: word ? `${count} ${word}` : count,
    count: factor === 1 ? numberOf(high ?? low) : last.value,
    rest: piece ? rest.slice(piece[0].length) : rest,
    line: `${lead}${count}${factor === 1 ? rest : agreeName(rest, last.value)}`,
  };
}

/** One ingredient line at `factor` times the recipe. A line with no number stays as written. */
export function scaleLine(line: string, factor: number): string {
  if (factor === 1) return line;
  try {
    // Each side of "plus" is an amount of its own, "1 egg plus 2 tablespoons milk",
    // unless the two are one mixed amount.
    const words = plain(line);
    const mixed = mixedAmount(words);
    const end = mixed ? mixed.from + mixed.amount.length : 0;
    const [first, ...others] = words.slice(end).split(/(\s+plus\s+|\s+\+\s+)/i);
    const scalePart = (part: string) => leadingAmount(part, factor)?.line
      // A measure can stand after the name: "Salt: 1 teaspoon", "About 2 cups stock".
      ?? (LINE.test(part) ? part : scaleMeasured(part, factor));
    const after = others.map((part, index) => index % 2 ? scalePart(part) : part).join('');
    return mixed ? `${leadingAmount(words.slice(0, end) + first, factor)?.line ?? words.slice(0, end) + first}${after}` : `${scalePart(first)}${after}`;
  } catch {
    // A line that cannot be scaled is still the recipe's line.
    return line;
  }
}

/** The mixed amount an ingredient line opens with, such as "1 lb 4 oz", and where it starts. */
function mixedAmount(line: string): { amount: string; from: number } | null {
  const found = LINE.exec(line);
  if (!found) return null;
  const from = found[1].length;
  const amount = MIXED.exec(line.slice(from))?.[0];
  return amount && together(amount, 1) !== null ? { amount, from } : null;
}

const PORTIONED = /\b(?:among|between|into)\s+(?:the\s+)?$/i;
const SERVED_IN = /^\s*(?:$|[.,;)])/;

/**
 * The amounts written inside a step's own words. `counted` holds the names of the
 * ingredients that are counted, so that "Add 2 eggs" changes and "2 minutes" does not.
 *
 * Only figures are scaled. A quantity written in words, "two tablespoons of warm
 * water", is left as written: we do not scale free text.
 */
export function scaleStepText(text: string, factor: number, counted: string[]): string {
  if (factor === 1) return text;
  try {
    return scaleWords(text, factor, counted);
  } catch {
    return text;
  }
}

// Words that may stand between a number and the thing it counts.
const BETWEEN = 'large|medium|small|whole|ripe|beaten|lightly|well|fresh|cold|warm|softened|melted|chopped|peeled|sliced|diced|room-temperature|hard-boiled|free-range';

function scaleWords(text: string, factor: number, counted: string[]): string {
  const measured = scaleMeasured(plain(text), factor, (before, after, unit) =>
    PER_ITEM.test(after) || /^cups$/i.test(unit) && PORTIONED.test(before) && SERVED_IN.test(after));
  if (!counted.length) return measured;
  const names = counted.map(name => [agreeWord(name, 1), agreeWord(name, 2)]).flat()
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const counts = new RegExp(`(?<![\\p{L}\\d/.,-])${QUANTITY}(\\s+(?:(?:${BETWEEN})\\s+){0,2})(${names})(?![\\p{L}])`, 'giu');
  return measured.replace(counts, (whole: string, low: string, join: string | undefined, high: string | undefined, gap: string, name: string) => {
    if ([low, high ?? low].some(words => tooBig(numberOf(words) * factor))) return whole;
    const [first, last] = [low, high ?? low].map(words => scaleAmount(numberOf(words), '', factor));
    return `${high ? `${first.text}${join}` : ''}${last.text}${gap}${agreeWord(name, last.value)}`;
  });
}

/** The last word of each counted line's name: "eggs" from "2 large eggs, beaten". */
export function countedNames(ingredients: string): string[] {
  return plain(ingredients).split('\n').flatMap(line => {
    const found = LINE.exec(line);
    const rest = found ? line.slice(found[0].length) : '';
    if (!found || SIZE.test(rest) || LEADING_UNIT.test(rest)) return [];
    const name = NAMED.exec(rest)![2].trim().split(/\s+/).pop();
    return name && /^\p{L}{3,}$/u.test(name) ? [name] : [];
  });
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

const NOTE_RANGE = new RegExp(`^\\s*${QUANTITY}(\\s*)(?:(${UNIT_WORDS})(?![\\p{L}])\\.?)?`, 'iu');

/**
 * A reading keeps the low end of "1–2 cups" as its quantity and the range in its
 * note. That note's range, scaled, and whatever else the note says; null when the
 * note is no such range.
 */
export function noteRange(notes: string, quantity: number, unit: string | null, factor: number): { amount: string; rest: string | null } | null {
  const found = NOTE_RANGE.exec(plain(notes));
  if (!found) return null;
  const [whole, low, join, high, gap, written = ''] = found;
  const same = written ? (measureOf(written) ?? PIECE.get(written.toLowerCase())) === (measureOf(unit ?? '') ?? PIECE.get((unit ?? '').toLowerCase())) : true;
  if (!high || !same || Math.abs(numberOf(low) - quantity) > 0.01) return null;
  const amount = scaled(low, join, high, gap || ' ', written || unit || '', factor);
  const rest = plain(notes).slice(whole.length).replace(/^[\s,;]+/, '');
  return amount === null ? null : { amount: amount.trim(), rest: rest || null };
}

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

/**
 * How many the recipe says it makes, as a number; null when it gives none, or
 * only the size of a pan.
 */
export function servingsOf(content: { kind: 'linked'; baseServings: number } | { kind: 'written'; yield?: string | null }): number | null {
  if (content.kind === 'linked') return content.baseServings;
  const words = plain(content.yield ?? '');
  const found = DOZENS.exec(words) ?? new RegExp(NUMBER).exec(words);
  if (!found || SIZE.test(words.slice(found.index + found[0].length))) return null;
  // "-4" is no number of servings, and neither is "1/0" or a thousand and more.
  if (/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/.test(words.slice(0, found.index))) return null;
  const [, count, named] = found.length > 1 ? found : [];
  const made = found.length > 1 ? (count ? numberOf(count) : DOZEN_WORDS[named.toLowerCase()]) * 12 : numberOf(found[0]);
  return made >= 0.5 && made <= 1000 ? made : null;
}
