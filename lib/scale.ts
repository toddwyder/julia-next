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
  if (measure === 'ounce') return weight(value, short);
  if (measure === 'pound') return weight(value * 16, short);
  // A recipe written in pints or quarts keeps its measure while it can.
  if ((measure === 'pint' || measure === 'quart') && isHalfStep(value)) return written(value, measure, short);
  return volume(value * SPOONS[measure]!, short);
}

// A capital C is Celsius, never a cup.
const measureOf = (unit: string) => (unit === 'C' ? undefined : MEASURES.get(unit.toLowerCase().replace(/\.$/, '')));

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
const UNIT = String.raw`(fl\.?\s?oz|${[...MEASURES.keys()].sort((a, b) => b.length - a.length).join('|')}|milliliters?|millilitres?|ml|kilograms?|kg|grams?|g|litres?|liters?|l|cloves?|cans?|sticks?)(?![\p{L}])\.?`;
// A number that is the size of something, not an amount of it: "9-inch", "9x13".
const SIZE = /^\s*(?:-\s*\p{L}|x\s*\d|×|(?:inch|in\b|cm\b|°))/u;
const MEASURED = new RegExp(`(?<![\\p{L}\\d/.,])${QUANTITY}(\\s*)${UNIT}`, 'giu');

const VULGAR: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅙': 1 / 6, '⅚': 5 / 6, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5 };

function numberOf(words: string): number {
  return words.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])/, ' $1').trim().split(/\s+/).reduce((total, part) => {
    if (part in VULGAR) return total + VULGAR[part];
    const [top, bottom] = part.split('/');
    return total + Number(top) / Number(bottom ?? 1);
  }, 0);
}

/**
 * One "quantity unit", or a range of them, scaled. A range is said in one unit
 * that holds both ends; where none does, each end is said in full.
 */
function scaled(low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, factor: number): string | null {
  const numbers = [low, high ?? low].map(numberOf);
  if (!numbers.every(Number.isFinite)) return null;
  const [first, last] = numbers.map(number => {
    const amount = scaleAmount(number, unit, factor);
    // "250g" stays closed up; a converted measure is written with a space.
    return !gap && !measureOf(unit) ? { ...amount, text: `${numberText(amount.value)}${amount.unit}` } : amount;
  });
  if (!high) return first.text;
  const measure = measureOf(unit);
  const short = SHORT.test(unit.replace(/\.$/, ''));
  if (!measure || !SPOONS[measure]) {
    if (!measure) return `${numberText(first.value)}${join}${last.text}`;
    // Weights: ounces hold both ends unless both are whole or half pounds.
    const ounces = numbers.map(number => nearest(number * factor * (measure === 'pound' ? 16 : 1), HALVES));
    const each = ounces.every(value => value >= 16 && isHalfStep(value / 16)) ? 'pound' : 'ounce';
    const [a, b] = ounces.map(value => (each === 'pound' ? value / 16 : value));
    return `${numberText(a)}${join}${written(b, each, short).text}`;
  }
  const totals = numbers.map(number => number * factor * SPOONS[measure]!);
  const holds: [Measure, number[], number][] = [
    ...(measure === 'pint' || measure === 'quart' ? [[measure, HALVES, 1 / 2] as [Measure, number[], number]] : []),
    ['cup', CUP_PARTS, 1 / 4], ['tablespoon', HALVES, 1], ['teaspoon', EIGHTHS, 0],
  ];
  // The recipe's own measure is tried first, then the others from the largest.
  holds.sort((a, b) => Number(b[0] === measure) - Number(a[0] === measure));
  for (const [each, parts, least] of holds) {
    const [a, b] = totals.map(total => total / SPOONS[each]!);
    if ([a, b].every(value => value === 0 || value >= least - EPSILON && Math.abs(nearest(value, parts) - value) < 0.01))
      return `${numberText(nearest(a, parts))}${join}${written(nearest(b, parts), each, short).text}`;
  }
  return `${first.text} to ${last.text}`;
}

// A number that is a temperature, not cups: "180 c".
const isTemperature = (number: string, unit: string) => unit === 'C' || (unit === 'c' && numberOf(number) > 30);

const scaleMeasured = (text: string, factor: number, keep: (before: string, after: string, unit: string, number: string) => boolean = () => false) =>
  text.replace(MEASURED, (whole: string, low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, at: number) =>
    isTemperature(high ?? low, unit) || keep(text.slice(0, at), text.slice(at + whole.length), unit, low)
      ? whole : scaled(low, join, high, gap, unit, factor) ?? whole);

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

const LINE = new RegExp(`^([^\\p{L}\\p{N}½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘.]*(?:(?:zest|juice)(?:\\s+and\\s+(?:zest|juice))?\\s+of\\s+)?)${QUANTITY}`, 'iu');
const LEADING_UNIT = new RegExp(`^\\s*${UNIT}`, 'iu');

/** One ingredient line at `factor` times the recipe. A line with no number stays as written. */
export function scaleLine(line: string, factor: number): string {
  if (factor === 1) return line;
  // Each side of "plus" is an amount of its own: "1 egg plus 2 tablespoons milk".
  return line.split(/(\s+plus\s+|\s+\+\s+)/i).map((part, index) => index % 2 ? part : scalePart(part, factor)).join('');
}

function scalePart(line: string, factor: number): string {
  const found = LINE.exec(line);
  // A measure can stand after the name: "Salt: 1 teaspoon", "About 2 cups stock".
  if (!found) return scaleMeasured(line, factor);
  const [whole, lead, low, join, high] = found;
  const rest = line.slice(whole.length);
  if (SIZE.test(rest)) return line;
  // A measured line may give the amount again, or add to it: "1 cup (190g) plus 2 tbsp".
  const measured = LEADING_UNIT.exec(rest);
  if (measured) return isTemperature(high ?? low, measured[1]) ? line : lead + scaleMeasured(line.slice(lead.length), factor);
  // A counted line's other numbers are the size of each one.
  if (![low, high ?? low].every(words => Number.isFinite(numberOf(words)))) return line;
  const amount = scaleAmount(numberOf(high ?? low), '', factor);
  const count = high ? `${scaleAmount(numberOf(low), '', factor).text}${join}${amount.text}` : amount.text;
  return `${lead}${count}${agreeName(rest, amount.value)}`;
}

// A measure that is per item, or that is the size of a tool or a vessel, does not
// grow with the recipe. The vessel must follow the measure itself: "1 cup water to
// the bowl" is an ingredient.
const PER_ITEM = /^\s*(?:(?:of\s+)?[\p{L}-]+\s+){0,3}?(?:per|each|for each|at a time)(?![\p{L}])/iu;
const VESSEL = /^[\s-]*(?:(?:baking|glass|ovenproof|oven-safe|casserole|mixing|heavy|sauce|measuring)[\s-]+){0,2}(?:measure|scoop|ladle|ramekin|sauce ?pan|pan|pot|dish|bowl|skillet|casserole|jar|tin|mou?ld)s?(?![\p{L}])/iu;
const PORTIONED = /\b(?:among|between|into)\s+(?:the\s+)?$/i;
const SERVED_IN = /^\s*(?:$|[.,;)])/;

/**
 * The amounts written inside a step's own words. `counted` holds the names of the
 * ingredients that are counted, so that "Add 2 eggs" changes and "2 minutes" does not.
 */
export function scaleStepText(text: string, factor: number, counted: string[]): string {
  if (factor === 1) return text;
  const measured = scaleMeasured(text, factor, (before, after, unit) =>
    PER_ITEM.test(after) || VESSEL.test(after) || /^cups$/i.test(unit) && PORTIONED.test(before) && SERVED_IN.test(after));
  if (!counted.length) return measured;
  const names = counted.map(name => [agreeWord(name, 1), agreeWord(name, 2)]).flat()
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const counts = new RegExp(`(?<![\\p{L}\\d/.,-])${QUANTITY}(\\s+(?:(?:large|medium|small|whole|ripe)\\s+)?)(${names})(?![\\p{L}])`, 'giu');
  return measured.replace(counts, (whole: string, low: string, join: string | undefined, high: string | undefined, gap: string, name: string) => {
    if (![low, high ?? low].every(words => Number.isFinite(numberOf(words)))) return whole;
    const [first, last] = [low, high ?? low].map(words => scaleAmount(numberOf(words), '', factor));
    return `${high ? `${first.text}${join}` : ''}${last.text}${gap}${agreeWord(name, last.value)}`;
  });
}

/** The last word of each counted line's name: "eggs" from "2 large eggs, beaten". */
export function countedNames(ingredients: string): string[] {
  return ingredients.split('\n').flatMap(line => {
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
  String.raw`\b(?:chill?(?:i|ie|y)(?:e?s)?|chipotles?|cayenne|ancho|jalape[nñ]os?|serranos?|habaneros?|gochugaru)\b`,
  String.raw`\b(?:allspice|anise|caraway|cardamom|celery seeds?|cinnamon|cumin|curry|fennel seeds?|fenugreek|five[- ]spice|garam masala|juniper|mace|nutmeg|paprika|saffron|sumac|turmeric|za'?atar|msg)\b`,
  String.raw`\b(?:garlic|onion|mustard|ginger) (?:powder|granules|salt|flakes)\b`, String.raw`\b(?:ground|whole) (?:cloves|ginger|coriander|mustard)\b`, String.raw`\bdry mustard\b`, String.raw`\bcoriander seeds?\b`,
  String.raw`\b(?:basil|bay (?:leaf|leaves)|chives|cilantro|coriander|dill|herbs?|herbes de provence|lavender|marjoram|mint|oregano|parsley|rosemary|sage|tarragon|thyme)\b`,
  String.raw`\b(?:seasoning|spices?|old bay|bouillon|stock (?:powder|cubes?))\b`,
].join('|'), 'i');

/** Past twice the recipe, salt, spices and leavening do not simply multiply. */
export function seasonNote(name: string, factor: number): string | null {
  return factor > 2 + EPSILON && SEASONING.test(name) ? 'season to taste' : null;
}

const UNSCALED: [string, RegExp][] = [
  ['pan size', /\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+|\d[- ]?(?:inch|cm)\b|\b(?:loaf|baking|cake|muffin|sheet|pie|springform) (?:pan|tin|dish|sheet)\b/i],
  ['oven temperature', /\d\s*°|\bdegrees\b|\b[1-5]\d\d\s?[FCfc]\b|\bgas mark\b/i],
  ['cooking time', /(?:\d|\ban?\b|half an)\s*(?:-\s*)?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)\b|\bovernight\b/i],
];

/** What the words mention that scaling leaves alone, said in one sentence; null at the original size. */
export function unchangedNote(text: string, factor: number): string | null {
  if (factor === 1) return null;
  const named = UNSCALED.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  if (!named.length) return null;
  const said = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  return `${said[0].toUpperCase()}${said.slice(1)} ${named.length > 1 ? 'were' : 'was'} not changed.`;
}

/**
 * How many the recipe says it makes, as a number; null when it gives none, or
 * only the size of a pan.
 */
export function servingsOf(content: { kind: 'linked'; baseServings: number } | { kind: 'written'; yield?: string | null }): number | null {
  if (content.kind === 'linked') return content.baseServings;
  const words = content.yield ?? '';
  const found = new RegExp(NUMBER).exec(words);
  if (!found || SIZE.test(words.slice(found.index + found[0].length))) return null;
  // "-4" is no number of servings, and neither is "1/0" or a thousand and more.
  if (/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/.test(words.slice(0, found.index))) return null;
  const made = numberOf(found[0]);
  return Number.isFinite(made) && made > 0 && made <= 1000 ? made : null;
}
