// What a recipe says it makes, as the screens change it: whether that number is a guess, and what
// the stored words become when a person enters another one. The words are the only thing kept.

import { SPOKEN_NUMBER, agreeWord, numberOf, servingsOf, servingsText, spokenYield } from './scale.ts';

const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:[.,]\d+)?(?:\s*\/\s*\d+|\s+\d+\s*\/\s*\d+|\s*[¼½¾⅓⅔⅛⅜⅝⅞])?|[¼½¾⅓⅔⅛⅜⅝⅞])`;
const RANGE = `${NUMBER}(?:\\s*(?:-|–|—|to|or)\\s*${NUMBER})?`;
// As servingsOf reads them: a count of dozens anywhere comes before the first number.
const DOZENS = new RegExp(String.raw`(?:${RANGE}|\b(?:half a|a|one|two|three))\s*dozen\b`, 'i');
const FIRST = new RegExp(RANGE, 'i');
// What follows a number in words and is replaced with it: the other end of a range.
const RANGE_END = new RegExp(String.raw`^\s*(?:-|–|—|to|or)\s*(?:${NUMBER}|${SPOKEN_NUMBER})(?:\s*dozen\b)?`, 'iu');
const GUESS = /(?:\b(?:about|approx\.?|approximately|around|roughly)|~)\s*$/i;

/** Where the words say their number, from the "about" before it where there is one. */
function numberIn(words: string) {
  const spoken = spokenYield(words);
  const found = spoken ? null : DOZENS.exec(words) ?? FIRST.exec(words);
  const index = spoken?.index ?? found?.index;
  if (index === undefined) return null;
  const to = spoken ? spoken.end + (RANGE_END.exec(words.slice(spoken.end))?.[0].length ?? 0) : index + found![0].length;
  const guess = GUESS.exec(words.slice(0, index));
  return { from: guess?.index ?? index, to, guess: Boolean(guess) };
}

/** Whether the number is a guess: the words say "about", or the like, before it. */
export const isGuess = (words: string | null | undefined): boolean => Boolean(words && numberIn(words)?.guess);

/** What the edit screen's box holds for these words: their number, or nothing where they give none. */
export function servingsBox(words: string | null | undefined): string {
  const made = servingsOf({ kind: 'written', yield: words });
  return made === null ? '' : String(Math.round(made * 100) / 100);
}

export const SERVINGS_PROBLEM = 'Servings must be a number from 0.5 to 1000, or empty.';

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
  // A number said in words is put in digits, so that both are said the same at another size.
  const spoken = words ? spokenYield(words) : null;
  // Dozens are servings, said in words as in digits.
  if (spoken && /dozen/i.test(words!.slice(spoken.index, spoken.end))) return null;
  const said = spoken ? `${words!.slice(0, spoken.index)}${spoken.made}${words!.slice(spoken.end)}` : words;
  const found = MADE.exec(said?.trim() ?? '');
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
