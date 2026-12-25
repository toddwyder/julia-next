// Cooking view only: puts each ingredient's amount beside its name in a step, so
// "Combine the flour with the salt" reads "Combine the flour (1 cup) with the
// salt (1 tsp)". The recipe is never changed; the words stay as written and an
// amount is only added where the ingredient is named and the step does not
// already give one.

const UNITS = '(?:cups?|c|tablespoons?|tbsps?|tbs|tbl|teaspoons?|tsps?|grams?|g|kilograms?|kgs?|kg|milliliters?|millilitres?|mls?|ml|liters?|litres?|l|ounces?|oz|pounds?|lbs?|lb|cans?|tins?|cloves?|pinch(?:es)?|dash(?:es)?|sticks?|slices?|bunch(?:es)?|handfuls?|packets?|packages?|sprigs?|heads?|stalks?|pieces?|fl\\.? ?oz|pints?|quarts?)';
const QUANTITY = '(?:[\\d¼½¾⅓⅔⅛⅜⅝⅞][\\d\\s/.¼½¾⅓⅔⅛⅜⅝⅞]*(?:\\s*(?:-|–|to|or)\\s*[\\d¼½¾⅓⅔⅛⅜⅝⅞][\\d\\s/.¼½¾⅓⅔⅛⅜⅝⅞]*)?|an?(?= ))';
const LINE = new RegExp(`^\\s*(${QUANTITY}\\s*(?:${UNITS}\\b\\.?)?)\\s*(?:of\\s+)?(.+)$`, 'i');
const SPLIT_NOTE = /\b(divided|plus|reserved?|for (?:the|serving|dusting|greasing|garnish))\b/i;

// A word that belongs to the ingredient it follows: "lemon juice", "basil leaves".
const PART = /^\s+(?:juice|zest|peel|rind|leaves|powder|paste|wedges|slices|flakes|seeds|sprigs)\b/i;

const singular = word => word.toLowerCase().replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');

/** One ingredient line into the name to look for and the amount to show, or null when it has no amount. */
export function readIngredient(line) {
  const match = LINE.exec(line.replace(/^[-•*]\s*/, '').replace(/\([^)]*\)/g, ' ').replace(/\s{2,}/g, ' '));
  if (!match) return null;
  const [name, ...note] = match[2].split(/,|\(/);
  const clean = name.trim();
  if (!clean) return null;
  const aside = note.join(',').replace(/\)/g, '').trim();
  const amount = match[1].trim() + (SPLIT_NOTE.test(aside) ? `, ${aside}` : '');
  const words = clean.split(/\s+/);
  return { name: clean, last: words[words.length - 1], amount };
}

const TAILS = /^(?:extract|powder|paste|flakes|essence)$/i;

/** Every way a step might name an ingredient: its name, each trailing run of its words ("packed brown sugar", "brown sugar", "sugar"), and the word before "extract". */
function namesFor(name) {
  const words = name.split(/\s+/);
  const keys = [name];
  for (let from = 1; from < words.length; from++) if (words[from].length >= 3 || from < words.length - 1) keys.push(words.slice(from).join(' '));
  if (words.length > 1 && TAILS.test(words[words.length - 1]) && words[words.length - 2].length >= 3) keys.push(words[words.length - 2]);
  return [...new Set(keys)];
}

/** Ingredient lines into what a step can name. A shortened name counts only when one ingredient owns it. */
export function ingredientsFrom(text) {
  const read = text.split('\n').map(readIngredient).filter(Boolean).map(item => ({ ...item, keys: namesFor(item.name) }));
  const owners = new Map();
  for (const item of read) for (const key of new Set(item.keys.map(singular))) owners.set(key, (owners.get(key) ?? 0) + 1);
  return read.flatMap(item => item.keys
    .filter(key => key === item.name || (key.length >= 3 && owners.get(singular(key)) === 1))
    .map(key => ({ key, amount: item.amount }))).sort((a, b) => b.key.length - a.key.length);
}

/** A step into pieces: plain text, and `{ name, amount }` where an amount belongs. */
export function stepWithAmounts(instruction, ingredients) {
  const taken = [];
  for (const { key, amount } of ingredients) {
    const pattern = new RegExp(`\\b${key.split(/\\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}(?:e?s)?\\b`, 'gi');
    for (const found of instruction.matchAll(pattern)) {
      const start = found.index;
      const end = start + found[0].length + (PART.exec(instruction.slice(start + found[0].length))?.[0].length ?? 0);
      if (taken.some(t => start < t.end && end > t.start)) continue;
      if (/\d\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?$/i.test(instruction.slice(Math.max(0, start - 14), start))) continue;
      if (/^\s*\(/.test(instruction.slice(end))) continue;
      taken.push({ start, end, amount, key });
    }
  }
  taken.sort((a, b) => a.start - b.start);
  const pieces = [];
  let at = 0;
  for (const { end, amount, key } of taken) {
    pieces.push({ text: instruction.slice(at, end) });
    pieces.push({ amount, key });
    at = end;
  }
  if (at < instruction.length) pieces.push({ text: instruction.slice(at) });
  return pieces;
}

/** Ingredients a step already lists by name (a linked recipe), as what `stepWithAmounts` looks for. A bare last word counts only when it is unique among them. */
export function namedIngredients(rows) {
  const ends = new Map();
  const last = row => singular(row.name.trim().split(/\s+/).pop());
  for (const row of rows) ends.set(last(row), (ends.get(last(row)) ?? 0) + 1);
  return rows.flatMap(row => {
    const word = row.name.trim().split(/\s+/).pop();
    const keys = [row.name.trim()];
    if (word.length >= 3 && ends.get(last(row)) === 1 && word !== keys[0]) keys.push(word);
    return keys.map(key => ({ key, amount: row.amount, id: row.ingredientId }));
  }).sort((a, b) => b.key.length - a.key.length);
}

/** The listed ingredients a step's words did not name, so none is lost when amounts move inline. */
export function unnamedRows(rows, ingredients, pieces) {
  const named = new Set(pieces.filter(piece => piece.key).map(piece => piece.key));
  return rows.filter(row => !ingredients.some(item => item.id === row.ingredientId && named.has(item.key)));
}
