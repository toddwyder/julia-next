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
  /** The servings were changed. At the recipe's own size the rules added for a changed size are left out. */
  resized: boolean;
  /** Whether an amount is the line's own, said again: "1 tablespoon each anise and coriander". */
  repeats: (one: Mention) => boolean;
  /** Whether a weight is what all the packages of that size hold: "2 10-ounce packages (567 g)". */
  holds: (all: Mention, size: Mention) => boolean;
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
// "10-ounce packages (": what follows is about the packages.
const A_PACKAGE_THEN = new RegExp(`^\\s*(?:${PACKAGE})\\s*\\(\\s*(?:about\\s+)?$`, 'iu');
// What may stand between two ways of saying one amount, so that a size said twice is a size twice.
const BETWEEN = /^\.?\s*[)\]]?\s*(?:[/,|]|or(?![\p{L}]))?\s*[([]?\s*$/iu;
const OFFERED = /(?:\bor|\bplus|\+)\s*[([]?\s*(?:(?:about|sub|substitute|use)\s+)?$/i;
// A length, a time or a share of something is never a count of the ingredient.
const NOT_A_COUNT = /^\s*-?\s*(?:inch(?:es)?|in(?![\p{L}])|["”″]|cm(?![\p{L}])|mm(?![\p{L}])|seconds?|secs?|minutes?|mins?(?![\p{L}])|hours?|hrs?|days?|degrees?|°|%|\/)/iu;
const ABOUT = /(?:\babout|\bapprox(?:imately|\.)?)\s*$/i;
// "1 heaping cup", "4 rounded tsp": how the measure is filled stands before its unit.
export const FILLED = '(?:rounded|heaped|heaping|level|scant|packed)';
const COUNTS_NEXT = /(?:\babout|\bapprox(?:imately|\.)?|~|\bor|\bplus|\+|\bie,?|\bi\.e\.,?|\bfrom|\beither|\bto serve|\blower end of)\s*[([]?\s*$/i;
// "kernels cut off 3": how many of the ingredient something is done to.
export const CUT_OFF = /\bcut off\s*$/i;
// "2 finely grated", "1 cut into wedges", "one for juice", "1 cob reserved": a part of the count and
// what is done with it. "cut into 2" after a number is what one piece is cut into.
const FOR = String.raw`for\s+(?:the\s+)?(?:juice|zest|wedges|serving|garnish|bottom|top)`;
export const USED = new RegExp(String.raw`^\s+(?:(?:(?:very|\p{L}+ly)\s+)*(?:grated|zested|juiced|cut|sliced|diced|minced|chopped|crushed|smashed|quartered|left|halved|peeled|reserved)|\p{L}+\s+reserved|${FOR})(?![\p{L}])`, 'iu');
// "squeeze 2", "cut 1 into wedges": the same said the other way round.
const DOING = '(?:squeeze|juice|zest|grate|cut|slice|chop|halve|quarter|peel|mince|crush|dice)';
const TOLD = new RegExp(String.raw`(?<![\p{L}-])${DOING}\s+$`, 'iu');
// "keep 1 for serving": these verbs take a time or a length too, "keep 2 weeks", so what follows the
// number has to show that it counts the ingredient.
const SAVING = String.raw`(?:leave|keep|reserve|set\s+aside|use)`;
const SAVED = new RegExp(String.raw`(?<![\p{L}-])${SAVING}\s+$`, 'iu');
const OF_THEM = String.raw`(?=\s*(?:$|[,.;:)]|(?:whole|intact|aside|back|for|and|of)(?![\p{L}])|to\s+(?:serve|garnish|decorate)))`;
const OF_THEM_NEXT = new RegExp(`^${OF_THEM}`, 'iu');
export const told = (before: string, after: string) => TOLD.test(before) || SAVED.test(before) && OF_THEM_NEXT.test(after);
// "one 3-inch piece", "one 10 1/2-ounce log": the count grows, the size of each stays.
export const SIZED_ONES = /^(\s+(?:\d+\s+)?[\d./½¼¾]+-(?:inch|cm|ounce|oz|pound|lb|g)\s+)(log|piece)s?(?![\p{L}])/iu;
// "3 slices", "2 big handfuls", "two standard cans", "1 stock cube".
const COUNTED_THING = /^\s+(?:(?:big|small|large|thick)\s+)?(?:slices|handfuls|standard\s+(?:tins?|cans?)|stock\s+cubes?|batch(?:es)?|recipes?(?=\s+of(?![\p{L}]))|strips?|scoops?)(?![\p{L}])/iu;
// "(1 large)", "(1 small scallion)": how many of the thing an amount is.
const OF_A_SIZE = /^\s+(?:large|medium|small)(?:\s+\p{L}+)?\s*(?=[)\]]|$)/iu;
// "zest of one lime".
const OF_ONE_FRUIT = /\b(?:zest|juice) of\s*$/i;
// A number that names a note, a size or a step, "see Note 1 for…", or a way of cutting, "cut in 4 slices".
const LABEL = /(?:\b(?:note|size|step|page|in)|\bno\.)\s*$/i;
// "17 oz total", and "1 1/4 pounds; 565g total".
const TOTAL = (words: Words) => new RegExp(String.raw`^\.?\s*(?:;\s*(?:${words.number})\s*(?:${words.unit})(?![\p{L}])\.?\s*)?(?:in\s+)?total(?![\p{L}])`, 'iu');
// "about 6 oz rotisserie chicken will work" offers another way to have all of it.
const INSTEAD = /^[^,;()]*(?<![\p{L}])will work(?![\p{L}])/iu;
const CUT = /\binto\s*$/i;
// "whisked into 1 cup water" and "divided into 1 cup and 1/4 cup" cut nothing.
export const SHARED_OUT = /\bdivided\s+into\s*$/i;
// The later amounts of "divided into 1 cup and …".
const LATER_SHARE = /\bdivided\s+into\s+[^,;:()]*\band\s+$/i;
const POURED = /\b(?:whisked|stirred|mixed|dissolved)\s+into\s*$/i;
// "3 cm of turmeric yields 1 teaspoon" is a ratio, and both sides of it stay.
const LENGTH_RATIO = /(?:inch(?:es)?|cm)(?![\p{L}])[^,;()]*\byields?\b[^,;()]*$/iu;

export function mentions(text: string, words: Words): Mention[] {
  const spoken = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
  // A number in words counts only before a size or a package: "two 8-oz bottles", not "a large one".
  // It also counts before what is done with it, "one for juice", and in "zest of one lime".
  const one = `${words.number}|(?<![\\p{L}])(?:${spoken})(?=[\\s-]+(?:\\d|(?:${PACKAGE})(?![\\p{L}])|${FOR}|cut\\s|standard\\s+(?:tins|cans)|(?:batch|recipe|strip|scoop)(?:es|s)?(?![\\p{L}])))`
    + `|(?<=(?:zest|juice) of )(?:${spoken})(?=\\s+(?:lime|lemon|orange))`
    + `|(?<=(?<![\\p{L}-])${DOING} )(?:${spoken})(?![\\p{L}-])`
    + `|(?<=(?<![\\p{L}-])${SAVING} )(?:${spoken})${OF_THEM}`;
  const unit = `(?:${words.unit})(?![\\p{L}])\\.?`;
  // "divided into 1 cup and 1/4 cup" is two amounts and no mixed one: \5 is the first's unit.
  const more = `(?:\\s+(?:(?:plus|and)\\s+)?(?:${words.number})\\s*(?!(?<=\\bdivided\\s+into\\s[^,;:()]*)\\5s?(?![\\p{L}]))${unit})`;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}.,])(?<!\\d\\/)(${one})(?:(\\s*(?:-|–|to(?![\\p{L}])|or(?![\\p{L}]))\\s*)(${one}))?(?:(\\s*-?\\s*(?:${FILLED}\\s+)?)(${words.unit})(?![\\p{L}])\\.?(${more}*))?`, 'giu');
  return [...text.matchAll(pattern)].map(found => {
    const [all, low, join, high, gap = '', measure, added] = found;
    return { start: found.index, end: found.index + all.length, low, join, high, gap, unit: measure, mixed: Boolean(added) };
  });
}

const isWeightOrVolume = (unit: string) => !/^(?:cloves?|cans?|sticks?)$/i.test(unit);

/** Whether the amount at `index` is the size of one piece or package rather than an amount. */
function isSize(text: string, all: Mention[], index: number, words: Words, context: Context): boolean {
  // Two ways of saying one size, "15 oz (425 g) can", stand or fall together.
  let first = index;
  let last = index;
  const joined = (a: Mention, b: Mention) => a.unit && b.unit && BETWEEN.test(text.slice(a.end, b.start));
  while (first > 0 && joined(all[first - 1], all[first])) first -= 1;
  while (last < all.length - 1 && joined(all[last], all[last + 1])) last += 1;
  const chain = all.slice(first, last + 1);
  // "2 10-ounce packages (567 g) or …": a weight of all of them, read before it is joined to what follows.
  const size = all[index - 1];
  if (context.resized && size?.gap.includes('-') && A_PACKAGE_THEN.test(text.slice(size.end, all[index].start)) && context.holds(all[index], size)) return false;
  if (chain.some(one => one.gap.includes('-'))) return true;
  if (OF_A_PACKAGE.test(text.slice(0, chain[0].start))) return true;
  if (context.beforeName && /^\s*\(\s*$/.test(text.slice(0, chain[0].start))) return true;
  const each = chain.some(one => PER_ONE.test(text.slice(one.end)));
  if (context.resized && each && chain.some(context.repeats)) return false;
  if (each || chain.some(one => A_PACKAGE.test(text.slice(one.end)))) return true;
  if (EACH_ONE.test(text.slice(0, chain[0].start))) return true;
  const after = text.slice(chain.at(-1)!.end);
  if (context.resized && (TOTAL(words).test(after) || INSTEAD.test(after))) return false;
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
  const amounts = context.resized && (POURED.test(before) || SHARED_OUT.test(before) && /^\s*and\s/i.test(after));
  // At the recipe's own size a division is said as written, its later amounts too.
  if (!context.resized && LATER_SHARE.test(before)) return false;
  if (CUT.test(before) && !amounts || LENGTH_RATIO.test(before)) return false;
  // "1/2 and 1/2 cups milk" may be two amounts or a name: it stays.
  if (context.beforeName && /^\s*and\s*$/i.test(before)) return false;
  // A bare "c" is as often Celsius as cups.
  if (found.unit === 'c' || found.unit === 'C') return false;
  if (found.unit) return !isWeightOrVolume(found.unit) || !isSize(text, all, index, words, context);
  if (NOT_A_COUNT.test(after)) return false;
  if (COUNTS_NEXT.test(before)) return true;
  if (context.resized && (CUT_OFF.test(before) || OF_ONE_FRUIT.test(before) && /^\s+(?:lime|lemon|orange)/i.test(after) || told(before, after) || SIZED_ONES.test(after)
    || !LABEL.test(before) && (USED.test(after) || COUNTED_THING.test(after))
    || /\(\s*$/.test(before) && OF_A_SIZE.test(after))) return true;
  // "2 x 400g tins", "two 8-ounce bottles", "1 bottle".
  if (new RegExp(`^\\s*(?:x\\s*)?(?:(?:${words.number})[\\s-]?(?:${words.unit})\\.?\\s+)?(?:${PACKAGE})(?![\\p{L}])`, 'iu').test(after)) return true;
  if (new RegExp(`^\\s*x\\s*(?:${words.number})[\\s-]?(?:${words.unit})`, 'iu').test(after)) return true;
  // "2 carrots yield ¾ cup", "1 large or 2 smaller".
  if (/^[^,;()\d]{0,30}?\byields?\b/i.test(after) && !/^\s*(?:inch|cm)/i.test(after)) return true;
  if (/(?:^|[(,;])\s*$/.test(before) && /^(?:\s+\p{L}+){1,2}\s+or\s+\d/u.test(after)) return true;
  // "4 or 5 sprigs" says the line's own number again.
  return found.high !== undefined && context.quantity !== null && Number(found.low) === context.quantity;
}
