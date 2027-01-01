// Which numbers further along an ingredient line grow with the servings. A second amount of the
// same thing does, "½ cup (110 grams)"; the size of one piece or package does not, "14-ounce can",
// "400 g each". A weight or volume grows unless something says it is a size; a bare number stays
// unless something says it counts the ingredient (including bare counts that add up to the line's
// own count). What cannot be told stays as written.

/** The number and unit patterns the line is read with. */
export type Words = { number: string; unit: string };

export type Context = {
  /** The line counts packages, so a weight or volume beside them is the size of one. */
  packaged: boolean;
  /** The line counts fillets, breasts and the like, where a bare weight usually means each. */
  pieces: boolean;
  /** The line is a counted ingredient (no weight or volume unit): "3 onions", "4 cloves garlic". */
  counted?: boolean;
  /** The line is measured by weight or volume: "2 pounds squash", "8 oz cheese". */
  measured?: boolean;
  /** For a note read beside its row: the row's words, its unit and its name. Absent for a whole line. */
  row?: { unit: string | null; name: string };
  /** The phrase starts at the line's count, before the name: a bracket there is the size of one, "1 (3 pound) chicken". */
  beforeName: boolean;
  /** The line's own number, which a range further along may say again, or parts in the note may add up to. */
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

export const SPOKEN = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

const VULGAR: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅙': 1 / 6, '⅚': 5 / 6, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5 };

/** The numeric value of a matched digit, fraction or spoken number. */
export function mentionValue(word: string): number {
  const spoken = SPOKEN.indexOf(word.toLowerCase());
  if (spoken >= 0) return spoken + 1;
  return word.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])/, ' $1').trim().split(/\s+/).reduce((total, part) => {
    if (part in VULGAR) return total + VULGAR[part];
    const [top, bottom] = part.split('/');
    return total + Number(top) / Number(bottom ?? 1);
  }, 0);
}

const PACKAGE = 'cans?|tins?|jars?|packages?|pkgs?|packets?|packs?|bottles?|blocks?|bags?|cartons?|box(?:es)?|tubs?|pouch(?:es)?|containers?';
// "2 bottles (750 ml)": the size of each, said after the package.
const OF_A_PACKAGE = new RegExp(`(?:^|[\\d½¼¾]|(?<![\\p{L}])(?:one|two|three|four|five|six))\\s*(?:x\\s*)?(?<![\\p{L}])(?:${PACKAGE})\\s*\\(\\s*(?:about\\s+)?$`, 'iu');
const EACH_AFTER = /^\.?\s*[)\]]?\s*each(?![\p{L}])/iu;
const PER_ONE = /^\.?\s*[)\]]?\s*(?:each|apiece|per)(?![\p{L}])/iu;
// "each about 1 3/4 cups" and "per 1 cup": per-one before the amount is a size or ratio too.
const EACH_ONE = /(?<![\p{L}])(?:each|per)\s+(?:(?:about|approx\.?|approximately)\s+)?$/iu;
const A_PACKAGE = new RegExp(`^\\.?\\s*[)\\]]?\\s*(?:${PACKAGE})(?![\\p{L}])`, 'iu');
// "10-ounce packages (": what follows is about the packages.
const A_PACKAGE_THEN = new RegExp(`^\\s*(?:${PACKAGE})\\s*\\(\\s*(?:about\\s+)?$`, 'iu');
// What may stand between two ways of saying one amount, so that a size said twice is a size twice.
const BETWEEN = /^\.?\s*[)\]]?\s*(?:[/,;|]|or(?![\p{L}]))?\s*[([]?\s*$/iu;
const OFFERED = /(?:\bor|\bplus|\+)\s*[([]?\s*(?:(?:about|sub|substitute|use)\s+)?$/i;
// "2 1/2 ounces or 70 g", "1 cup (240 ml)": one amount said twice.
const SAME_AMOUNT = /^\.?\s*[)\]]?\s*(?:[/|]|or(?![\p{L}]))?\s*[([]?\s*$/iu;
// "1 block, 14 ounces": the size of the one package just named.
const ONE_PACKAGE_THEN = new RegExp(`(?<![\\d./½¼¾⅓⅔\\p{L}])(?:1|one)\\s+(?:${PACKAGE}),\\s*$`, 'iu');
// A part of a note that is nothing but a count of a thing: "5 stalks", "1 bunch", "2 medium zucchini", "1 large".
const COUNT_ALONE = /^\s+(?:(large|medium|small|big)(?![\p{L}]))?\s*([\p{L}-]+)?\s*(?=$|[,;(])/iu;
const THING = /^(?:pieces?|stalks?|bunch(?:es)?|heads?|bulbs?)$/i;
// A length, time, temperature, percent, ratio, ordinal, hyphenated compound or rate is never a count.
const NOT_A_COUNT = /^\s*(?:-?\s*(?:inch(?:es)?|in(?![\p{L}])|["”″]|cm(?![\p{L}])|mm(?![\p{L}])|centimet(?:er|re)s?|millimet(?:er|re)s?|seconds?|secs?|minutes?|mins?(?![\p{L}])|hours?|hrs?|days?|weeks?|months?|years?|degrees?|°|º|%|percent(?![\p{L}])|\/|:(?=\d))|(?:st|nd|rd|th)(?![\p{L}])|-\s*[x×]|-\p{L}|(?:times?|ways?|sides?|at\s+a\s+time|by\s+one)(?![\p{L}]))/iu;
const TEMP_LETTER = /^\s*[FC](?![\p{L}])/u;
// "50/50", "80/20": a ratio written with a slash, never a cooking fraction.
const RATIO_FRACTION = /^(\d+)\/(\d+)$/;
const isRatioFraction = (word: string) => {
  const found = RATIO_FRACTION.exec(word);
  return Boolean(found && (Number(found[1]) >= Number(found[2]) || Number(found[2]) > 16));
};
// "about 30 olives per 1 cup": both sides of a per-unit ratio stay.
const PER_RATIO = /^[^,;()\d]*\bper\s+\d/i;
const ABOUT = /(?:\babout|\bapprox(?:imately|\.)?)\s*$/i;
// "1 heaping cup", "4 rounded tsp": how the measure is filled stands before its unit.
export const FILLED = '(?:rounded|heaped|heaping|level|scant|packed)';
// Markers that always introduce a count (including at the recipe's own size).
const COUNTS_NEXT = /(?:\babout|\bapprox(?:imately|\.)?|~|\bor|\bplus|\+|\bie,?|\bi\.e\.,?|\bfrom|\blower end of)\s*[([]?\s*$/i;
// Markers added when the servings change: "either 2 large", "to serve 4", "zest of one lime".
const RESIZED_NEXT = /(?:\beither|\bor\s+use|\bto\s+serve|\b(?:zest|juice)\s+of)\s*[([]?\s*$/i;
// "a large one", "the other one": English pronoun "one", never a count.
const PRONOUN_ONE = String.raw`(?<=\b(?:a|an|the|each|every|any|another|either|neither|which|this|that|other|big|small|large|medium|ripe|sweet|whole)\s+)one`;
// A single bare count below the line's count followed by a preparation or destination:
// "4 peeled and left whole", "2 finely grated", "2 for the top", "1 cut in half", "set aside 1 to garnish".
const PARTIAL = /^\s+(?:(?:for|to)\s+\p{L}|(?:(?:very|\p{L}+ly)\s+)*(?:\p{L}+ed|cut|left|whole|split|torn|broken|ground|beaten)(?![\p{L}]))/iu;
// "one 3-inch piece", "one 10 1/2-ounce log": the count grows, the size of each stays.
export const SIZED_ONES = /^(\s+(?:\d+\s+)?[\d./½¼¾]+-(?:inch|cm|ounce|oz|pound|lb|g)\s+)(log|piece)s?(?![\p{L}])/iu;
// "1 slice", "2 thick slices", "1 big handful", "two standard cans", "2 stock cubes", "one batch".
const COUNTED_THING = /^\s+(?:(?:big|small|large|thick|thin)\s+)?(?:slices?|handfuls?|standard\s+(?:tins?|cans?)|stock\s+cubes?|batch(?:es)?|recipes?(?=\s+of(?![\p{L}]))|strips?|scoops?)(?![\p{L}])/iu;
// "(1 large)", "(1 small scallion)", "(1 bulb)", "(2 medium onions)": a restated count in brackets.
const PAREN_COUNT = /^\s+(?:(?:large|medium|small|big)\s+)?\p{L}+\s*(?=[)\]]|$)/iu;
// A number that names a note, a size, a step or a way of cutting, "see Note 1", "cut in 4 slices".
const LABEL = /(?:\b(?:note|size|step|page|in|grade|type|part|stage|option|method|rack|speed|setting|gas\s+mark)|\bno\.|#)\s*$/i;
// "17 oz total", and "1 1/4 pounds; 565g total".
const TOTAL = (words: Words) => new RegExp(String.raw`^\.?\s*(?:;\s*(?:${words.number})\s*(?:${words.unit})(?![\p{L}])\.?\s*)?(?:in\s+)?total(?![\p{L}])`, 'iu');
// "about 6 oz rotisserie chicken will work" offers another way to have all of it.
const INSTEAD = /^[^,;()]*(?<![\p{L}])will work(?![\p{L}])/iu;
const CUT = /\binto\s*$/i;
// Pieces cut out of a weighed ingredient ("2 pounds squash, cut into 8 rounds") grow with the weight;
// pieces cut from a counted thing ("1 squash, cut into 8 wedges") are per thing and stay.
const CUT_PIECES = /\b(?:cut|sliced)(?:\s+\p{L}+)?\s+into\s*$/iu;
// "cut into 8 rounds", "into 25 (about 1-inch) sticks": a count stands apart. "1 1/2–inch", "1- to 2-inch" are sizes.
const COUNT_APART = /^(?:\s*(?:\(|$)|\s+(?!(?:x|to|ounce|oz|g)(?![\p{L}]))\p{L})/iu;
// "one to go on each cookie", "each cut into 6 wedges": a number said of each thing is not of them all.
const OF_EACH = (before: string, after: string) => /(?<![\p{L}])each(?![\p{L}])[^,;()]*$/iu.test(before) || /^[^,;()]*(?<![\p{L}])each(?![\p{L}])/iu.test(after);
// "whisked into 1 cup water" and "divided into 1 cup and 2 tablespoons" cut nothing.
const SHARED_OUT = /\bdivided\s+into\s*$/i;
// The later amounts of "divided into 1/2 cup, 1/4 cup, and 1/4 cup".
const LATER_SHARE = /\bdivided\s+into\s+[^;:()]*(?:,\s*(?:and\s+)?|\band\s+)$/i;
const POURED = /\b(?:whisked|stirred|mixed|dissolved)\s+into\s*$/i;
// "3 cm of turmeric yields 1 teaspoon" is a ratio, and both sides of it stay.
const LENGTH_RATIO = /(?:inch(?:es)?|cm)(?![\p{L}])[^,;()]*\byields?\b[^,;()]*$/iu;

export function mentions(text: string, words: Words): Mention[] {
  const spoken = SPOKEN.join('|');
  const one = `${words.number}|(?<![\\p{L}-])(?!${PRONOUN_ONE})(?:${spoken})(?![\\p{L}-])`;
  const unit = `(?:${words.unit})(?![\\p{L}])\\.?`;
  // Inside "divided into ...", "1 cup and 2 tablespoons" is two separate amounts, never one mixed amount.
  const more = `(?:\\s+(?:(?:plus|(?<!\\bdivided\\s+into\\s[^,;:()]*)and)\\s+)?(?:${words.number})\\s*${unit})`;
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
  const lead = text.slice(0, chain[0].start);
  if (context.beforeName && /^\s*(?:(?:large|medium|small)\s+)?\(\s*$/i.test(lead) && !TOTAL(words).test(text.slice(chain.at(-1)!.end))) return true;
  const each = chain.some(one => EACH_AFTER.test(text.slice(one.end)));
  if (context.resized && each && chain.some(context.repeats)) return false;
  if (each || chain.some(one => PER_ONE.test(text.slice(one.end)) || A_PACKAGE.test(text.slice(one.end)))) return true;
  if (EACH_ONE.test(lead)) return true;
  if (context.resized && ONE_PACKAGE_THEN.test(lead) && !chain.some(context.repeats) && !TOTAL(words).test(text.slice(chain.at(-1)!.end))) return true;
  const after = text.slice(chain.at(-1)!.end);
  if (context.resized && (TOTAL(words).test(after) || INSTEAD.test(after))) return false;
  if (context.pieces && !/^[^,;()]*\)?\s*(?:in )?total\b/i.test(after)) return true;
  // "(about 4 1/2 cups)" beside the cans is what is in all of them.
  const total = /^cups?$/i.test(chain[0].unit ?? '') && (ABOUT.test(lead) || new RegExp(FILLED, 'i').test(chain[0].gap));
  return context.packaged && !total && !OFFERED.test(lead);
}

/** Whether a bare number mention is disqualified from ever being a count of the ingredient. */
function bareBlocked(text: string, one: Mention): boolean {
  const before = text.slice(0, one.start);
  const after = text.slice(one.end);
  if (CUT.test(before) || LENGTH_RATIO.test(before) || LABEL.test(before)) return true;
  if (NOT_A_COUNT.test(after) || TEMP_LETTER.test(after) || PER_ONE.test(after) || PER_RATIO.test(after)) return true;
  if (isRatioFraction(one.low) || one.high && isRatioFraction(one.high)) return true;
  // "Three Crabs" is a name.
  return /^\p{Lu}/u.test(one.low) && /^\s+\p{Lu}/u.test(after);
}

/** A number with no unit that could count a share of the ingredient. "or 2 chopped tomatoes" is another way to have it. */
const isShare = (text: string, one: Mention) => !one.unit && one.high === undefined && !bareBlocked(text, one) && !/\bor\s+$/i.test(text.slice(0, one.start));

/** Indices of bare counts in `all` that add up to `quantity` (sharing out the ingredient). */
function summingIndices(text: string, all: Mention[], quantity: number): Set<number> {
  const parts: { index: number; value: number }[] = [];
  all.forEach((one, index) => {
    if (!isShare(text, one)) return;
    const value = mentionValue(one.low);
    if (Number.isFinite(value) && value > 0) parts.push({ index, value });
  });
  if (parts.length < 2) return new Set();
  const sum = parts.reduce((total, part) => total + part.value, 0);
  return Math.abs(sum - quantity) < 1e-6 ? new Set(parts.map(part => part.index)) : new Set();
}

/** Where the part of the note that `index` is in starts. */
function partStart(text: string, index: number): number {
  const found = [...text.slice(0, index).matchAll(/[:;,]\s+|\)\s*/g)].at(-1);
  return found ? found.index + found[0].length : 0;
}

/**
 * Where a note starts to share the ingredient out, "2 grated … 1 cut into wedges" or
 * "divided (1 cup for sauce, 1 cup for rice)"; null where it does not.
 */
export function divisionStart(text: string, words: Words, quantity: number, counted: boolean): number | null {
  const all = mentions(text, words);
  // "divided into 1 cup and 1/4 cup", "divided (1 cup for sauce, 1 cup for rice)".
  const divided = /\bdivided\b/i.exec(text);
  if (divided) {
    const afterDivided = all.filter(one => one.start >= divided.index + divided[0].length && (Boolean(one.unit) || !bareBlocked(text, one)));
    const apart = afterDivided.filter((one, index) => !index || !SAME_AMOUNT.test(text.slice(afterDivided[index - 1].end, one.start)));
    if (apart.length >= 2 && apart.some(one => Boolean(one.unit))) {
      return partStart(text, divided.index);
    }
  }
  if (!counted) return null;
  const summed = summingIndices(text, all, quantity);
  const first = summed.size
    ? all[[...summed][0]]
    : all.find(one => isShare(text, one) && PARTIAL.test(text.slice(one.end)) && mentionValue(one.low) < quantity);
  return first ? partStart(text, first.start) : null;
}

/**
 * Whether a bare number is the row's amount said again as a count of things, "6 ounces celery,
 * 5 stalks": the count is all that part of the note says, and it names a size, a piece or the
 * ingredient. "16-20 count" and "00 flour" do not.
 */
function countsTheRow(before: string, after: string, row: NonNullable<Context['row']>): boolean {
  if (!row.unit || !/(?:^|[,;])\s*$/.test(before)) return false;
  const found = COUNT_ALONE.exec(after);
  if (!found) return false;
  const [, size, thing = ''] = found;
  if (size || THING.test(thing)) return true;
  const singular = (word: string) => word.toLowerCase().replace(/(?:es|s)$/, '');
  return Boolean(thing) && row.name.split(/[^\p{L}]+/u).some(word => word && singular(word) === singular(thing));
}

/** Whether the number at `index` is an amount of the ingredient, and so follows the servings. */
export function grows(text: string, all: Mention[], index: number, words: Words, context: Context): boolean {
  const found = all[index];
  const before = text.slice(0, found.start);
  const after = text.slice(found.end);
  const amounts = context.resized && Boolean(found.unit) && (POURED.test(before) || SHARED_OUT.test(before) && /^\s*(?:,|and\s)/i.test(after));
  // At the recipe's own size a division is said as written, its later amounts too.
  if (!context.resized && LATER_SHARE.test(before)) return false;
  const perThing = OF_EACH(before, after);
  const weighedCut = context.resized && !perThing && Boolean(context.measured) && !context.packaged && !found.unit && CUT_PIECES.test(before) && COUNT_APART.test(after) && !NOT_A_COUNT.test(after);
  if (CUT.test(before) && !amounts && !weighedCut || LENGTH_RATIO.test(before)) return false;
  // "1/2 and 1/2 cups milk" may be two amounts or a name: it stays.
  if (context.beforeName && /^\s*and\s*$/i.test(before)) return false;
  // A bare "c" is as often Celsius as cups.
  if (found.unit === 'c' || found.unit === 'C') return false;
  if (found.unit) return !isWeightOrVolume(found.unit) || !isSize(text, all, index, words, context);
  if (weighedCut) return true;
  if (bareBlocked(text, found)) return false;
  if (context.resized && !perThing && !context.packaged && context.row && countsTheRow(before, after, context.row)) return true;
  if (COUNTS_NEXT.test(before)) return true;
  if (context.resized && !perThing) {
    if (RESIZED_NEXT.test(before) || SIZED_ONES.test(after) || COUNTED_THING.test(after)) return true;
    if (/\(\s*$/.test(before) && PAREN_COUNT.test(after)) return true;
    if (context.counted && context.quantity !== null && context.quantity > 0) {
      if (summingIndices(text, all, context.quantity).has(index)) return true;
      const value = mentionValue(found.low);
      if (found.high === undefined && value > 0 && value < context.quantity && PARTIAL.test(after)) return true;
    }
  }
  // "2 x 400g tins", "two 8-ounce bottles", "1 [15-ounce] can", "1 bottle".
  if (new RegExp(`^\\s*(?:x\\s*)?(?:[([]?(?:${words.number})[\\s-]?(?:${words.unit})\\.?[)\\]]?\\s+)?(?:${PACKAGE})(?![\\p{L}])`, 'iu').test(after)) return true;
  if (new RegExp(`^\\s*x\\s*(?:${words.number})[\\s-]?(?:${words.unit})`, 'iu').test(after)) return true;
  // "2 carrots yield ¾ cup", "1 large or 2 smaller".
  if (/^[^,;()\d]{0,30}?\byields?\b/i.test(after) && !/^\s*(?:inch|cm)/i.test(after)) return true;
  if (/(?:^|[(,;])\s*$/.test(before) && /^(?:\s+\p{L}+){1,2}\s+or\s+\d/u.test(after)) return true;
  // "4 or 5 sprigs" says the line's own number again.
  // A fraction or a word, "½–1", is read so only once the servings change.
  const low = context.resized ? mentionValue(found.low) : Number(found.low);
  return found.high !== undefined && context.quantity !== null && low === context.quantity;
}
