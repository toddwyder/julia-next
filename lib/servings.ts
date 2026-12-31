// What a recipe says it makes, as the screens change it: whether that number is a guess, and what
// the stored words become when a person enters another one. The words are the only thing kept.

import { agreeWord, numberOf, servingsOf, servingsText } from './scale.ts';

const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:[.,]\d+)?(?:\s*\/\s*\d+|\s+\d+\s*\/\s*\d+|\s*[¼½¾⅓⅔⅛⅜⅝⅞])?|[¼½¾⅓⅔⅛⅜⅝⅞])`;
const RANGE = `${NUMBER}(?:\\s*(?:-|–|—|to|or)\\s*${NUMBER})?`;
// As servingsOf reads them: a count of dozens anywhere comes before the first number.
const DOZENS = new RegExp(String.raw`(?:${RANGE}|\b(?:half a|a|one|two|three))\s*dozen\b`, 'i');
const FIRST = new RegExp(RANGE, 'i');
const GUESS = /(?:\b(?:about|approx\.?|approximately|around|roughly)|~)\s*$/i;

/** Where the words say their number, from the "about" before it where there is one. */
function numberIn(words: string) {
  const found = DOZENS.exec(words) ?? FIRST.exec(words);
  if (!found) return null;
  const guess = GUESS.exec(words.slice(0, found.index));
  return { from: guess?.index ?? found.index, to: found.index + found[0].length, guess: Boolean(guess) };
}

/** Whether the number is a guess: the words say "about", or the like, before it. */
export const isGuess = (words: string | null | undefined): boolean => Boolean(words && numberIn(words)?.guess);

/** What the edit screen's box holds for these words: their number, or nothing where they give none. */
export function servingsBox(words: string | null | undefined): string {
  const made = servingsOf({ kind: 'written', yield: words });
  return made === null ? '' : String(Math.round(made * 100) / 100);
}

/**
 * The words to keep when a person enters `typed` for a recipe that said `words`: the number and its
 * "about" are replaced and the rest stays. Null for an emptied box, which keeps no words, and
 * undefined for what is no number of servings.
 */
export function enteredYield(words: string | null | undefined, typed: string): string | null | undefined {
  const entered = typed.trim();
  if (!entered) return null;
  const number = Number(entered.replace(',', '.'));
  if (!/^\d+(?:[.,]\d+)?$/.test(entered) || number < 0.5 || number > 1000) return undefined;
  // Words with no number to replace, such as a pan's size, give way to it.
  const found = words && servingsBox(words) ? numberIn(words) : null;
  return found ? `${words!.slice(0, found.from)}${number}${words!.slice(found.to)}` : String(number);
}

// "2 cups", "Makes 1 loaf", "about 2 cups of sauce": a number and one phrase for what there is that
// many of. A second number, a bracket or a comma means the words say more than a scaled number can.
const MADE = new RegExp(String.raw`^(?:(?:makes|yields?)\b:?\s*)?((?:about|approx\.?|approximately|around|roughly|~)\s*)?(${NUMBER})\s+(\p{L}[\p{L} -]*)$`, 'iu');
// People are served, and a dozen is a number itself.
const SERVED = /\b(?:servings?|serves|people|persons?|portions?|dozen|to|or|as)\b/i;

/** "Makes 4 cups" for what a recipe says it makes, at `factor` times the recipe; null where it says servings. */
export function madeSaid(words: string | null | undefined, factor: number): string | null {
  const found = MADE.exec(words?.trim() ?? '');
  if (!found || SERVED.test(found[3])) return null;
  const [, about = '', number, what] = found;
  const before = numberOf(number);
  const made = before * factor;
  const [head, ...of] = what.split(/(?= of )/);
  const [, start, noun] = /^(.*?)(\S+)$/.exec(head)!;
  // Only going between one and many changes the word, so "crostini" and "dates" stay as written.
  const agreed = before > 1 === made > 1 ? noun : agreeWord(noun, made);
  return `Makes ${about}${servingsText(made)} ${start}${agreed}${of.join('')}`;
}
