// Which numbers further along an ingredient line grow with the servings. A second amount of the
// same thing does, "½ cup (110 grams)"; the size of one piece or package does not, "14-ounce can",
// "400 g each". A weight or volume grows unless something says it is a size; a bare number stays
// unless something says it counts the ingredient. What cannot be told stays as written.

/** The number and unit patterns the line is read with. */
export type Words = { number: string; unit: string };

export type Context = {
  /** The line counts packages, so a weight or volume beside them is the size of one. */
  packaged: boolean;
  /** The line counts fillets, breasts and the like, where a bare weight usually means each. */
  pieces: boolean;
  /** The phrase starts at the line's count, before the name: a bracket there is the size of one, "1 (3 pound) chicken". */
  beforeName: boolean;
  /** The line's own number, which a range further along may say again. */
  quantity: number | null;
};

/** One number, or range of numbers, in a phrase, with its unit where it has one. */
export type Mention = {
  start: number; end: number;
  low: string; join?: string; high?: string;
  gap: string; unit?: string;
  /** "1 lb 2 oz", one amount in two measures. */
  mixed: boolean;
};

const PACKAGE = 'cans?|tins?|jars?|packages?|pkgs?|packets?|packs?|bottles?|blocks?|bags?|cartons?|box(?:es)?|tubs?|pouch(?:es)?|containers?';
// "2 bottles (750 ml)": the size of each, said after the package.
const OF_A_PACKAGE = new RegExp(`(?:^|[\\d½¼¾]|(?<![\\p{L}])(?:one|two|three|four|five|six))\\s*(?:x\\s*)?(?<![\\p{L}])(?:${PACKAGE})\\s*\\(\\s*(?:about\\s+)?$`, 'iu');
const PER_ONE = /^\.?\s*[)\]]?\s*(?:each|apiece|per)(?![\p{L}])/iu;
// "each about 1 3/4 cups": "each" before the amount is the size of one too.
const EACH_ONE = /(?<![\p{L}])each\s+(?:(?:about|approx\.?|approximately)\s+)?$/iu;
const A_PACKAGE = new RegExp(`^\\.?\\s*[)\\]]?\\s*(?:${PACKAGE})(?![\\p{L}])`, 'iu');
// What may stand between two ways of saying one amount, so that a size said twice is a size twice.
const BETWEEN = /^\.?\s*[)\]]?\s*(?:[/,|]|or(?![\p{L}]))?\s*[([]?\s*$/iu;
const OFFERED = /(?:\bor|\bplus|\+)\s*[([]?\s*(?:(?:about|sub|substitute)\s+)?$/i;
// A length, a time or a share of something is never a count of the ingredient.
const NOT_A_COUNT = /^\s*-?\s*(?:inch(?:es)?|in(?![\p{L}])|["”″]|cm(?![\p{L}])|mm(?![\p{L}])|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|degrees?|°|%|\/)/iu;
const ABOUT = /(?:\babout|\bapprox(?:imately|\.)?)\s*$/i;
// "1 heaping cup", "4 rounded tsp": how the measure is filled stands before its unit.
export const FILLED = '(?:rounded|heaped|heaping|level|scant)';
const COUNTS_NEXT = /(?:\babout|\bapprox(?:imately|\.)?|~|\bor|\bplus|\+|\bie,?|\bi\.e\.,?|\bfrom|\blower end of)\s*[([]?\s*$/i;
const CUT = /\binto\s*$/i;
// "3 cm of turmeric yields 1 teaspoon" is a ratio, and both sides of it stay.
const LENGTH_RATIO = /(?:inch(?:es)?|cm)(?![\p{L}])[^,;()]*\byields?\b[^,;()]*$/iu;

export function mentions(text: string, words: Words): Mention[] {
  const spoken = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
  // A number in words counts only before a size or a package: "two 8-oz bottles", not "a large one".
  const one = `${words.number}|(?<![\\p{L}])(?:${spoken})(?=[\\s-]+(?:\\d|(?:${PACKAGE})(?![\\p{L}])))`;
  const unit = `(?:${words.unit})(?![\\p{L}])\\.?`;
  const more = `(?:\\s+(?:(?:plus|and)\\s+)?(?:${words.number})\\s*${unit})`;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}.,])(?<!\\d\\/)(${one})(?:(\\s*(?:-|–|to(?![\\p{L}])|or(?![\\p{L}]))\\s*)(${one}))?(?:(\\s*-?\\s*(?:${FILLED}\\s+)?)(${words.unit})(?![\\p{L}])\\.?(${more}*))?`, 'giu');
  return [...text.matchAll(pattern)].map(found => {
    const [all, low, join, high, gap = '', measure, added] = found;
    return { start: found.index, end: found.index + all.length, low, join, high, gap, unit: measure, mixed: Boolean(added) };
  });
}

const isWeightOrVolume = (unit: string) => !/^(?:cloves?|cans?|sticks?)$/i.test(unit);

/** Whether the amount at `index` is the size of one piece or package rather than an amount. */
function isSize(text: string, all: Mention[], index: number, context: Context): boolean {
  // Two ways of saying one size, "15 oz (425 g) can", stand or fall together.
  let first = index;
  let last = index;
  const joined = (a: Mention, b: Mention) => a.unit && b.unit && BETWEEN.test(text.slice(a.end, b.start));
  while (first > 0 && joined(all[first - 1], all[first])) first -= 1;
  while (last < all.length - 1 && joined(all[last], all[last + 1])) last += 1;
  const chain = all.slice(first, last + 1);
  if (chain.some(one => one.gap.includes('-'))) return true;
  if (OF_A_PACKAGE.test(text.slice(0, chain[0].start))) return true;
  if (context.beforeName && /^\s*\(\s*$/.test(text.slice(0, chain[0].start))) return true;
  if (chain.some(one => PER_ONE.test(text.slice(one.end)) || A_PACKAGE.test(text.slice(one.end)))) return true;
  if (EACH_ONE.test(text.slice(0, chain[0].start))) return true;
  if (context.pieces && !/^[^,;()]*\)?\s*(?:in )?total\b/i.test(text.slice(chain.at(-1)!.end))) return true;
  // "(about 4 1/2 cups)" beside the cans is what is in all of them.
  const total = /^cups?$/i.test(chain[0].unit ?? '') && (ABOUT.test(text.slice(0, chain[0].start)) || new RegExp(FILLED, 'i').test(chain[0].gap));
  return context.packaged && !total && !OFFERED.test(text.slice(0, chain[0].start));
}

/** Whether the number at `index` is an amount of the ingredient, and so follows the servings. */
export function grows(text: string, all: Mention[], index: number, words: Words, context: Context): boolean {
  const found = all[index];
  const before = text.slice(0, found.start);
  const after = text.slice(found.end);
  if (CUT.test(before) || LENGTH_RATIO.test(before)) return false;
  // "1/2 and 1/2 cups milk" may be two amounts or a name: it stays.
  if (context.beforeName && /^\s*and\s*$/i.test(before)) return false;
  // A bare "c" is as often Celsius as cups.
  if (found.unit === 'c' || found.unit === 'C') return false;
  if (found.unit) return !isWeightOrVolume(found.unit) || !isSize(text, all, index, context);
  if (NOT_A_COUNT.test(after)) return false;
  if (COUNTS_NEXT.test(before)) return true;
  // "2 x 400g tins", "two 8-ounce bottles", "1 bottle".
  if (new RegExp(`^\\s*(?:x\\s*)?(?:(?:${words.number})[\\s-]?(?:${words.unit})\\.?\\s+)?(?:${PACKAGE})(?![\\p{L}])`, 'iu').test(after)) return true;
  if (new RegExp(`^\\s*x\\s*(?:${words.number})[\\s-]?(?:${words.unit})`, 'iu').test(after)) return true;
  // "2 carrots yield ¾ cup", "1 large or 2 smaller".
  if (/^[^,;()\d]{0,30}?\byields?\b/i.test(after) && !/^\s*(?:inch|cm)/i.test(after)) return true;
  if (/(?:^|[(,;])\s*$/.test(before) && /^(?:\s+\p{L}+){1,2}\s+or\s+\d/u.test(after)) return true;
  // "4 or 5 sprigs" says the line's own number again.
  return found.high !== undefined && context.quantity !== null && Number(found.low) === context.quantity;
}
