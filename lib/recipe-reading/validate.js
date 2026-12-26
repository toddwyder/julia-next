// What to point out to the person about a reading that has the right shape.
// Nothing is corrected. This is only a helper, kept simple on purpose: it may
// point at a line that is fine, and reading the screen is the real check.
import { isHeading, linesOf } from './shape.js';

const GLYPHS = { '⅐': '1/7', '⅑': '1/9', '⅒': '1/10', '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12 };
// A mixed number ("1 1/2", "1-1/2", "1 and 1/2"), a fraction, or a plain number.
const AMOUNT = /(\d+)(?:\s+and\s+|\s*-\s*|\s+)(\d+)\/(\d+)|(\d+)\/(\d+)|\d{1,3}(?:,\d{3})+|\d*\.\d+|\d+/g;

const plain = line => line.replace(/[⅐⅑⅒½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, glyph => ` ${GLYPHS[glyph]}`).replaceAll('⁄', '/').replace(/[‐‑]/g, '-').toLowerCase();

/** Every number written anywhere in a line, both ends of a range included. */
export function numbersIn(line) {
  const text = plain(line);
  const digits = [...text.matchAll(AMOUNT)].map(([all, whole, top, bottom, numerator, denominator]) => {
    if (whole) return Number(whole) + top / bottom;
    return numerator ? numerator / denominator : Number(all.replaceAll(',', ''));
  });
  const words = (text.match(/[a-z]+/g) ?? []).filter(word => Object.hasOwn(WORDS, word)).map(word => WORDS[word]);
  return [...digits, ...words];
}

const same = (a, b) => Math.abs(a - b) < 1e-10;

// An AI rounds a third, sixth, seventh or ninth. Every other amount must be exact.
function answers(quantity, amount) {
  if (same(quantity, amount)) return true;
  const repeats = [3, 6, 7, 9].some(parts => same(amount * parts, Math.round(amount * parts)));
  return repeats && [2, 3, 4].some(places => same(quantity, Number(amount.toFixed(places))));
}

/**
 * @param {import('./shape.js').Reading} reading one that `parseReading` accepted for this text
 * @param {{ ingredients: string, steps: string }} text
 * @returns {{ list: 'ingredients' | 'steps', line: number, text: string }[]}
 */
export function flagsFor(reading, text) {
  const written = new Map(linesOf(text.ingredients).map(({ line, text: words }) => [line, words]));
  const flags = [];
  for (const ingredient of reading.ingredients) {
    const { line, quantity, name } = ingredient;
    const flag = message => flags.push({ list: 'ingredients', line, text: message });
    const numbers = numbersIn(written.get(line));
    if (quantity === null) {
      if (numbers.length) flag('This line has a number, but no amount was read.');
    } else if (!numbers.some(number => answers(quantity, number))) {
      flag(`The amount ${quantity} is not written in this line.`);
    }
    // A heading's words are its own, numbers and all, so long as they are the line's.
    if (isHeading(ingredient)) {
      if (!name || !written.get(line).includes(name)) flag('The heading read is not the one written in this line.');
      continue;
    }
    if (!name) flag('No ingredient name was read.');
    else if (/\p{N}/u.test(name)) flag('The name has a number in it.');
  }
  const used = new Map();
  for (const { uses } of reading.steps) for (const { ingredientId, share } of uses) used.set(ingredientId, (used.get(ingredientId) ?? 0) + (share ?? 0));
  for (const { id, name } of reading.ingredients) {
    if (!(used.get(id) > 1 + 1e-9)) continue;
    for (const step of reading.steps) {
      if (step.uses.some(use => use.ingredientId === id && use.share !== null)) {
        flags.push({ list: 'steps', line: step.line, text: `Together the steps use more ${name || 'of one ingredient'} than the recipe lists.` });
      }
    }
  }
  return flags;
}
