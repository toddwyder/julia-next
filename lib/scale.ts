// Scaling a recipe to another number of servings, for display only: nothing here
// is ever stored. At the original size (factor 1) every text comes back as written.
//
// US customary kitchen measures, from NIST Handbook 44, Appendix C, "General
// Tables of Units of Measurement", units of liquid measure and cooking
// equivalents (https://www.nist.gov/pml/owm/publications/nist-handbooks):
// 3 tsp = 1 Tbsp, 16 Tbsp = 1 cup (so 4 Tbsp = ¼ cup), 2 cups = 1 pint,
// 2 pints = 1 quart, and 16 oz = 1 lb (avoirdupois weight).

import { pluralizeName } from './recipe-reading/pluralize.js';

type Measure = 'teaspoon' | 'tablespoon' | 'cup' | 'pint' | 'quart' | 'ounce' | 'pound';
type Amount = { value: number; unit: string; text: string };

// Every spelling read as a kitchen measure. Any other unit is only counted.
const SPELLINGS: Record<Measure, string[]> = {
  teaspoon: ['teaspoon', 'teaspoons', 'tsp', 'tsps'],
  tablespoon: ['tablespoon', 'tablespoons', 'tbsp', 'tbsps', 'tbs', 'tbl'],
  cup: ['cup', 'cups', 'c'],
  pint: ['pint', 'pints', 'pt'],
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
const SHORT = /^(?:tsps?|tbsps?|tbs|tbl|c|pt|qt|oz|lbs?)$/i;

// Words that count pieces of a thing, and so agree with the number.
const PIECES = new Map(Object.entries({ clove: 'cloves', can: 'cans', tin: 'tins', pinch: 'pinches', dash: 'dashes', slice: 'slices', stick: 'sticks', sprig: 'sprigs', rib: 'ribs', stalk: 'stalks', head: 'heads', bunch: 'bunches', packet: 'packets', package: 'packages', gram: 'grams' }));
const PIECE = new Map([...PIECES].flatMap(([one, many]) => [[one, one], [many, one]]));

const EPSILON = 1e-9;
const EIGHTHS = [0, 1 / 8, 1 / 4, 1 / 2, 3 / 4, 1];
const CUP_PARTS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
const HALVES = [0, 1 / 2, 1];

/** The nearest measurable amount, never nothing; halfway between two goes up. */
function nearest(number: number, parts: number[]): number {
  const whole = Math.floor(number + EPSILON);
  const rest = number - whole;
  let best = parts[0];
  for (const part of parts) if (Math.abs(part - rest) <= Math.abs(best - rest) + EPSILON) best = part;
  return whole + best || parts[1];
}

const isHalfStep = (number: number) => Math.abs(number * 2 - Math.round(number * 2)) < 1e-6 && number > EPSILON;

const GLYPHS: [number, string][] = [[1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾']];

function numberText(number: number): string {
  const whole = Math.floor(number + EPSILON);
  const glyph = GLYPHS.find(([part]) => Math.abs(number - whole - part) < 1e-6)?.[1] ?? '';
  return `${whole || !glyph ? whole.toLocaleString('en') : ''}${glyph}`;
}

function written(value: number, measure: Measure, short: boolean): Amount {
  const unit = WRITTEN[measure][short ? 'short' : 'words'][value > 1 + EPSILON ? 1 : 0];
  return { value, unit, text: `${numberText(value)} ${unit}` };
}

function teaspoons(value: number, short: boolean): Amount {
  const rounded = nearest(value, EIGHTHS);
  const spoons = rounded / 3;
  return spoons >= 1 - EPSILON && isHalfStep(spoons) ? tablespoons(spoons, short) : written(rounded, 'teaspoon', short);
}

function tablespoons(value: number, short: boolean): Amount {
  const inCups = value / 16;
  if (inCups >= 1 / 4 - EPSILON && Math.abs(nearest(inCups, CUP_PARTS) - inCups) < 1e-6) return cups(inCups, short);
  if (value >= 1 - EPSILON && isHalfStep(value)) return written(value, 'tablespoon', short);
  return teaspoons(value * 3, short);
}

// Pints and quarts only for a whole number of them: "3 cups" reads better than "1½ pints".
function cups(value: number, short: boolean): Amount {
  if (value < 1 / 4 - EPSILON) return tablespoons(value * 16, short);
  const rounded = nearest(value, CUP_PARTS);
  const whole = (size: number) => Math.abs(rounded / size - Math.round(rounded / size)) < EPSILON && rounded >= size - EPSILON;
  if (whole(4)) return written(rounded / 4, 'quart', short);
  if (whole(2)) return written(rounded / 2, 'pint', short);
  return written(rounded, 'cup', short);
}

function pounds(value: number, short: boolean): Amount {
  return value >= 1 / 2 - EPSILON && isHalfStep(value) ? written(value, 'pound', short) : written(nearest(value * 16, HALVES), 'ounce', short);
}

const CONVERT: Record<Measure, (value: number, short: boolean) => Amount> = {
  teaspoon: teaspoons,
  tablespoon: tablespoons,
  cup: cups,
  pint: (value, short) => isHalfStep(value) && !(value >= 2 - EPSILON && isHalfStep(value / 2)) ? written(value, 'pint', short) : cups(value * 2, short),
  quart: (value, short) => isHalfStep(value) ? written(value, 'quart', short) : cups(value * 4, short),
  ounce: (value, short) => value >= 16 - EPSILON && isHalfStep(value / 16) ? written(value / 16, 'pound', short) : written(nearest(value, HALVES), 'ounce', short),
  pound: pounds,
};

const measureOf = (unit: string) => MEASURES.get(unit.toLowerCase().replace(/\.$/, ''));

/** `quantity` of `unit` (null or '' for a counted thing), times `factor`, as a kitchen can measure it. */
export function scaleAmount(quantity: number, unit: string | null, factor: number): Amount {
  const given = unit === 'each' ? '' : unit ?? '';
  const value = quantity * factor;
  const measure = measureOf(given);
  if (measure) return CONVERT[measure](value, SHORT.test(given.replace(/\.$/, '')));
  const rounded = nearest(value, HALVES);
  const one = PIECE.get(given.toLowerCase());
  const label = one ? (rounded > 1 ? PIECES.get(one)! : one) : given;
  return { value: rounded, unit: label, text: `${numberText(rounded)}${label ? ` ${label}` : ''}` };
}

// ---- amounts inside written words

const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛⅜⅝⅞]|\d+\/\d+|\d{1,3}(?:,\d{3})+|\d*\.\d+|\d+|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const QUANTITY = String.raw`(${NUMBER})(?:(\s*(?:-|–|to|or)\s*)(${NUMBER}))?`;
const UNIT = String.raw`(fl\.?\s?oz|${[...MEASURES.keys()].sort((a, b) => b.length - a.length).join('|')}|milliliters?|millilitres?|ml|kilograms?|kg|grams?|g|litres?|liters?|l|cloves?|cans?|sticks?)(?![\p{L}])\.?`;
// A number that is the size of something, not an amount of it: "9-inch", "9x13".
const SIZE = /^\s*(?:-\s*\p{L}|x\s*\d|×|(?:inch|in\b|cm\b|°))/u;
const MEASURED = new RegExp(`(?<![\\p{L}\\d/.,])${QUANTITY}(\\s*)${UNIT}`, 'giu');

const VULGAR: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };

function numberOf(words: string): number {
  return words.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞])/, ' $1').trim().split(/\s+/).reduce((total, part) => {
    if (part in VULGAR) return total + VULGAR[part];
    const [top, bottom] = part.split('/');
    return total + Number(top) / Number(bottom ?? 1);
  }, 0);
}

// How many of the smallest measure of its kind each one holds.
const HOLDS: Record<Measure, number> = { teaspoon: 1, tablespoon: 3, cup: 48, pint: 96, quart: 192, ounce: 1, pound: 16 };

/** One "quantity unit", or a range of them, scaled. A range is said in one measure, the smaller end's. */
function scaled(low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, factor: number): string {
  const one = (words: string) => {
    const amount = scaleAmount(numberOf(words), unit, factor);
    // "250g" stays closed up; a converted measure is written with a space.
    const closed = !gap && !measureOf(unit);
    return { ...amount, text: closed ? `${numberText(amount.value)}${amount.unit}` : amount.text };
  };
  const first = one(low);
  if (!high) return first.text;
  const last = one(high);
  const measure = measureOf(first.unit);
  if (!measure || measure === measureOf(last.unit)) return `${numberText(first.value)}${join}${last.text}`;
  const value = nearest(numberOf(high) * factor * HOLDS[measureOf(unit)!] / HOLDS[measure], measure === 'teaspoon' ? EIGHTHS : HALVES);
  return `${numberText(first.value)}${join}${written(value, measure, SHORT.test(unit)).text}`;
}

const scaleMeasured = (text: string, factor: number, keep: (before: string, after: string) => boolean = () => false) =>
  text.replace(MEASURED, (whole: string, low: string, join: string | undefined, high: string | undefined, gap: string, unit: string, at: number) =>
    keep(text.slice(0, at), text.slice(at + whole.length)) ? whole : scaled(low, join, high, gap, unit, factor));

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

const LINE = new RegExp(`^([^\\p{L}\\p{N}½¼¾⅓⅔⅛⅜⅝⅞.]*(?:(?:zest|juice)(?:\\s+and\\s+(?:zest|juice))?\\s+of\\s+)?)${QUANTITY}`, 'iu');
const LEADING_UNIT = new RegExp(`^\\s*${UNIT}`, 'iu');

/** One ingredient line at `factor` times the recipe. A line with no number stays as written. */
export function scaleLine(line: string, factor: number, { agree = true } = {}): string {
  if (factor === 1) return line;
  // Each side of "plus" is an amount of its own: "1 egg plus 2 tablespoons milk".
  return line.split(/(\s+plus\s+|\s+\+\s+)/i).map((part, index) => index % 2 ? part : scalePart(part, factor, agree)).join('');
}

function scalePart(line: string, factor: number, agree: boolean): string {
  const found = LINE.exec(line);
  // A measure can stand after the name: "Salt: 1 teaspoon", "About 2 cups stock".
  if (!found) return scaleMeasured(line, factor);
  const [whole, lead, low, join, high] = found;
  const rest = line.slice(whole.length);
  if (SIZE.test(rest)) return line;
  // A measured line may give the amount again, or add to it: "1 cup (190g) plus 2 tbsp".
  if (LEADING_UNIT.test(rest)) return lead + scaleMeasured(line.slice(lead.length), factor);
  // A counted line's other numbers are the size of each one.
  const amount = scaleAmount(numberOf(high ?? low), '', factor);
  const count = high ? `${scaleAmount(numberOf(low), '', factor).text}${join}${amount.text}` : amount.text;
  return `${lead}${count}${agree ? agreeName(rest, amount.value) : rest}`;
}

// A measure that is per item, or names a tool or a vessel, does not grow with the recipe.
const PER_ITEM = /^\s*(?:(?:of\s+)?[\p{L}-]+\s+){0,3}?(?:per\b|each\b|for each\b|at a time\b|(?:measure|scoop|ladle|ramekin|sauce ?pan|pan|pot|dish|bowl|skillet|casserole|jar|tin|mou?ld)s?\b)/iu;
const INTO = /\b(?:each|into|among|between)\s+(?:a\s+)?$/i;

/**
 * The amounts written inside a step's own words. `counted` holds the names of the
 * ingredients that are counted, so that "Add 2 eggs" changes and "2 minutes" does not.
 */
export function scaleStepText(text: string, factor: number, counted: string[]): string {
  if (factor === 1) return text;
  const measured = scaleMeasured(text, factor, (before, after) => PER_ITEM.test(after) || INTO.test(before));
  if (!counted.length) return measured;
  const names = counted.map(name => [agreeWord(name, 1), agreeWord(name, 2)]).flat()
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const counts = new RegExp(`(?<![\\p{L}\\d/.,])(${NUMBER})(\\s+(?:(?:large|medium|small|whole|ripe)\\s+)?)(${names})(?![\\p{L}])`, 'giu');
  return measured.replace(counts, (_, number: string, gap: string, name: string) => {
    const amount = scaleAmount(numberOf(number), '', factor);
    return `${amount.text}${gap}${agreeWord(name, amount.value)}`;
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

const SEASONING = /salt\b|\bpeppercorns?\b|(?<!\b(?:bell|green|red|yellow|orange|sweet|jalape[nñ]o|chill?i|poblano|serrano|banana) )\bpepper\b(?! (?:jack|sauce))|\bpepper flakes\b|baking (?:soda|powder)|bicarbonate|\byeast\b|cream of tartar|\b(?:cinnamon|nutmeg|cumin|paprika|turmeric|cayenne|allspice|cardamom|garam masala|chill?i (?:powder|flakes)|curry powder|ground (?:cloves|ginger|coriander|mustard)|oregano|thyme|rosemary|sage|seasoning|spices?)\b/i;

/** Past twice the recipe, salt, spices and leavening do not simply multiply. */
export function seasonNote(name: string, factor: number): string | null {
  return factor > 2 + EPSILON && SEASONING.test(name) ? 'season to taste' : null;
}

const UNSCALED: [string, RegExp][] = [
  ['pan size', /\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+|\d[- ]?(?:inch|cm)\b|\b(?:loaf|baking|cake|muffin|sheet|pie|springform) (?:pan|tin|dish|sheet)\b/i],
  ['oven temperature', /\d\s*°|\bdegrees\b|\b[1-5]\d\d\s?[FC]\b|\bgas mark\b/i],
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
  const found = new RegExp(NUMBER).exec(content.yield ?? '');
  if (!found || SIZE.test(content.yield!.slice(found.index + found[0].length))) return null;
  return numberOf(found[0]) || null;
}
