// Cooking view only: puts each ingredient's amount in front of its name where a
// step first names it, ahead of every word of the mention ("brown sugar"), as
// recipes are written, so "Combine the flour with the salt" reads
// "Combine 1 cup flour with 1 tsp salt". The recipe itself is never changed. An
// amount is only added where the ingredient is named and the step does not
// already give one; where the step says "half the oil", or names a part such as
// "lemon juice", or the amount is split ("divided"), or the step names a kind
// the ingredient line does not, or another word stands between "the" and the name, the amount follows in brackets instead, so the
// step is never made to say something else.

const UNITS = '(?:cups?|c|tablespoons?|tbsps?|tbs|tbl|teaspoons?|tsps?|grams?|g|kilograms?|kgs?|kg|milliliters?|millilitres?|mls?|ml|liters?|litres?|l|ounces?|oz|pounds?|lbs?|lb|cans?|tins?|cloves?|pinch(?:es)?|dash(?:es)?|sticks?|slices?|bunch(?:es)?|handfuls?|packets?|packages?|sprigs?|heads?|stalks?|pieces?|splash(?:es)?|drizzles?|knobs?|squeezes?|sprinkles?|glugs?|fl\\.? ?oz|pints?|quarts?)';
const QUANTITY = '(?:[\\d¼½¾⅓⅔⅛⅜⅝⅞][\\d\\s/.¼½¾⅓⅔⅛⅜⅝⅞]*(?:\\s*(?:-|–|to|or)\\s*[\\d¼½¾⅓⅔⅛⅜⅝⅞][\\d\\s/.¼½¾⅓⅔⅛⅜⅝⅞]*)?|an?(?=\\s+(?:' + UNITS + ')\\b))';
const LINE = new RegExp(`^\\s*(${QUANTITY}\\s*(?:${UNITS}\\b\\.?)?)\\s*(?:of\\s+)?(.+)$`, 'i');
export const SPLIT_NOTE = /\b(divided|plus|reserved?|for (?:the|serving|dusting|greasing|garnish))\b/i;

// A word that belongs to the ingredient it follows: "lemon juice", "basil leaves".
const PART = /^\s+(?:juice|zest|peel|rind|leaves|powder|paste|wedges|slices|flakes|seeds|sprigs)\b/i;

// "Juice of 1 lemon", "Zest and juice of 2 limes": named by what they make.
const OF_THE = /^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/i;

// A word of a step or of an ingredient line; two spellings of one word count as one.
const WORD = "(?:all[ -]purpose|extra[ -]virgin|[\\p{L}'’-]+)";
const WORDS = new RegExp(WORD, 'giu');
const WORD_BEFORE = new RegExp(`(?<![\\p{L}'’-])(${WORD})\\s+$`, 'iu');
const plainWord = word => word.toLowerCase().replace(/[ -]/g, '');
// Words of a line that are never part of how a step names its ingredient.
const NOT_NAMING = new RegExp(`^(?:${UNITS}|a|an|the|and|or|of|to|for|in|on|with|at|as|from|into|plus|some|each|your|half|rest|remaining|more|extra|reserved|divided|serving)$`, 'i');
// Words that make a different ingredient of the noun they stand before.
const QUALIFIER = /(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|coconut|baking|powdered|icing|caster|granulated|demerara|muscovado|plain|all[ -]purpose|self-raising|bread|cake|whole-wheat|rice|corn|almond|peanut|heavy|double|whipping|sour|condensed|evaporated|kosher|sea|flaky|boiling|lukewarm|iced|black|red|green)\s+$/iu;

/** The words of an ingredient's line that a step may put before its name. */
export function wordsOf(text) {
  const words = (text.match(WORDS) ?? []).flatMap(word => [word, ...word.split('-')]);
  return new Set(words.filter(word => !NOT_NAMING.test(word)).map(plainWord));
}

const singular = word => word.toLowerCase().replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');

/** One ingredient line into the name to look for and the amount to show, or null when it has no amount. */
export function readIngredient(line) {
  // Tick boxes and bullets copied from a recipe site come before the quantity.
  const plain = line.replace(/^[^\p{L}\p{N}¼½¾⅓⅔⅛⅜⅝⅞]+/u, '').replace(/\([^)]*\)/g, ' ').replace(/\*+/g, '').replace(/\s{2,}/g, ' ');
  const of = OF_THE.exec(plain);
  if (of) {
    const inner = LINE.exec(of[2]);
    if (!inner) return null;
    const noun = inner[2].split(/,|\(/)[0].trim().split(/\s+/).pop();
    if (!noun) return null;
    const names = [...of[1].toLowerCase().matchAll(/zest|juice/g)].map(part => `${noun} ${part[0]}`);
    return { name: names[0], names, last: names[0].split(' ').pop(), amount: `${inner[1].trim()} ${noun}`, after: true };
  }
  const match = LINE.exec(plain);
  if (!match) return null;
  const [name, ...note] = match[2].split(/,|\(/);
  const clean = name.trim();
  if (!clean) return null;
  const aside = note.join(',').replace(/\)/g, '').trim();
  const quantity = match[1].trim();
  const amount = (/^an?\s/i.test(quantity) ? `${quantity} of` : quantity) + (SPLIT_NOTE.test(aside) ? `, ${aside}` : '');
  const words = clean.split(/\s+/);
  return { name: clean, last: words[words.length - 1], amount };
}

const FORMS = /^(?:extract|essence|powder|paste|flakes|chips|chunks|morsels|syrup|sauce)$/i;
const NUTS = /^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachios?|peanuts?|macadamias?|nuts?)$/i;
const MODS = 'melted|softened|chopped|ripe|large|small|medium|fresh|freshly|ground|dried|unsalted|salted|minced|mashed|diced|sliced|beaten|packed|grated|shredded|toasted|cooked|raw|whole|crushed|peeled|cold|warm|hot|lightly|finely|roughly|room-temperature|semi-sweet|dark|light';
// Measure words that also open a step as what to do: an amount only after "a" or before "of".
const VERB_UNITS = '(?:sprinkles?|drizzles?|squeezes?|splash(?:es)?|dash(?:es)?|slices?)';
const GIVEN_UNIT = new RegExp(`\\b(?:(?!${VERB_UNITS}\\b)${UNITS}\\.?\\s+(?:of\\s+)?|${VERB_UNITS}\\s+of\\s+|an?\\s+${VERB_UNITS}\\s+)(?:the\\s+)?(?:(?:${MODS})\\s+)*$`, 'i');
const GIVEN_NUMBER = /[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\s+)?$/i;
const SENTENCE_END = /[.!?;]\s+(?=\p{Lu})/u;
const UNKNOWN_WORD = /\bthe\s+[\w-]+\s+$/i;
const BEFORE = new RegExp(`(?:\\b(the)\\s+)?((?:\\b(?:${MODS})\\s+)*)$`, 'i');
const ALREADY = new RegExp(`\\b(?:a|an|some|each|every|any|your)\\s+(?:(?:${MODS})\\s+)*$`, 'i');
const PARTIAL = new RegExp(`\\b(?:half|quarter|third|remaining|rest|all|both|more|extra)\\s+(?:of\\s+)?(?:the\\s+)?(?:(?:${MODS})\\s+)*$`, 'i');

/** Every way a step might name an ingredient: its name, each trailing run of its words ("packed brown sugar", "brown sugar", "sugar"), and the word before "extract". */
function namesFor(name) {
  const words = name.split(/\s+/);
  const keys = [name];
  for (let from = 1; from < words.length; from++) if (words[from].length >= 3 || from < words.length - 1) keys.push(words.slice(from).join(' '));
  if (words.length > 1 && FORMS.test(words[words.length - 1]) && words[words.length - 2].length >= 3) keys.push(words[words.length - 2]);
  if (NUTS.test(words[words.length - 1])) keys.push('nuts');
  if (words.length > 1 && /^vanilla$/i.test(words.find(w => /^vanilla$/i.test(w)) ?? '')) keys.push('vanilla');
  return [...new Set(keys)];
}

/** Ingredient lines into what a step can name. A shortened name counts only when one ingredient owns it. */
export function ingredientsFrom(text) {
  const read = text.split('\n').flatMap(line => {
    const item = readIngredient(line);
    return item ? (item.names ?? [item.name]).map(name => ({ ...item, name, words: wordsOf(line) })) : [];
  });
  return matchers(read, ({ amount, words, after }, id) => ({ id, amount, words, after: after === true }));
}

/** What `stepWithAmounts` looks for: every way to name each item. A shortened name counts only when one item owns it. */
function matchers(items, entry) {
  const named = items.map(item => ({ item, keys: namesFor(item.name) }));
  const owners = new Map();
  for (const { keys } of named) for (const key of new Set(keys.map(singular))) owners.set(key, (owners.get(key) ?? 0) + 1);
  return named.flatMap(({ item, keys }, index) => keys
    .filter(key => key === item.name || (key.length >= 3 && owners.get(singular(key)) === 1))
    .map(key => ({ key, ...entry(item, index) }))).sort((a, b) => b.key.length - a.key.length);
}

/** A step into pieces: plain text, and `{ name, amount }` where an amount belongs. */
export function stepWithAmounts(instruction, ingredients) {
  const mentions = [];
  for (const { key, id, amount, words, after: always } of ingredients) {
    const pattern = new RegExp(`\\b${key.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}(?:e?s)?\\b`, 'gi');
    for (const found of instruction.matchAll(pattern)) {
      const part = PART.exec(instruction.slice(found.index + found[0].length))?.[0].length ?? 0;
      const end = found.index + found[0].length + part;
      // The mention starts at the first word before the name that the ingredient's line also has.
      let start = found.index;
      for (let word; (word = WORD_BEFORE.exec(instruction.slice(0, start))) && words?.has(plainWord(word[1]));) start = word.index;
      const before = instruction.slice(0, start);
      const lead = BEFORE.exec(before);
      if (mentions.some(t => lead.index < t.end && end > t.cut)) continue;
      // A mention that states its own amount is still the first one, so no later mention takes it.
      const given = GIVEN_NUMBER.test(before.split(SENTENCE_END).at(-1)) || GIVEN_UNIT.test(before) || ALREADY.test(before)
        || /^\s*\(/.test(instruction.slice(end));
      const unknown = QUALIFIER.test(before) || (!lead[1] && UNKNOWN_WORD.test(before.slice(0, lead.index)));
      mentions.push({ cut: lead.index, keep: lead.index + (lead[1] ? lead[0].length - lead[2].length : 0), end, amount: given ? '' : amount, key, id: id ?? key,
        after: always || unknown || part > 0 || amount.includes(', ') || PARTIAL.test(before) });
    }
  }
  mentions.sort((a, b) => a.cut - b.cut);
  const pieces = [];
  const seen = new Set();
  let at = 0;
  for (const { cut, keep, end, amount, key, id, after } of mentions) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!amount) continue;
    if (after) { pieces.push({ text: instruction.slice(at, end) }, { amount, key, after: true }); at = end; }
    else { pieces.push({ text: instruction.slice(at, cut) }, { amount, key }); at = keep; }
  }
  if (at < instruction.length) pieces.push({ text: instruction.slice(at) });
  return pieces;
}

/** Ingredients a step already lists by name (a linked recipe, or a reading), as what `stepWithAmounts` looks for. */
export function namedIngredients(rows) {
  return matchers(rows.map(row => ({ ...row, name: row.name.trim() })),
    row => ({ id: row.ingredientId, amount: row.amount, words: wordsOf(row.name) }));
}

/** The listed ingredients a step's words did not name, so none is lost when amounts move inline. */
export function unnamedRows(rows, ingredients, pieces) {
  const named = new Set(pieces.filter(piece => piece.key).map(piece => piece.key));
  return rows.filter(row => !ingredients.some(item => item.id === row.ingredientId && named.has(item.key)));
}
