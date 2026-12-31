// An AI reading has no number for "a little flour for rolling", so those words arrive in the
// row's notes. This takes them back out, so the row can say them where a cook does.

import { pluralizeName } from './recipe-reading/pluralize.js';

const MEASURE = '(?:pinch(?:es)?|dash(?:es)?|handfuls?|smidg[eo]ns?|splash(?:es)?|drizzles?|squeezes?|sprinkles?|knobs?|drops?)';
const LEAD = new RegExp(`^((?:(?:a few|a couple of|an?) )?${MEASURE}(?: of)?|a little(?: bit of| of)?|a bit(?: of)?|a few|a couple of|some)(?![\\w-])[\\s,]*(.*)$`, 'i');
// "pinch", as a reading may note it, is said "a pinch of"; "pinches" stands as it is.
const BARE_ONE = /^(?:pinch|dash|handful|smidg[eo]n|splash|drizzle|squeeze|sprinkle|knob|drop)(?: of)?$/;
const NEEDS_OF = new RegExp(`(?:${MEASURE}|a bit)$`, 'i');

/** The row's words as one phrase, or null where the notes do not open with a word amount. */
export function wordAmount(name: string, notes: string | null | undefined): { amount: string; name: string; rest: string } | null {
  const found = LEAD.exec(notes?.trim() ?? '');
  if (!found) return null;
  const [, words, rest] = found;
  const said = words.toLowerCase();
  const amount = BARE_ONE.test(said) ? `a ${said}` : said;
  return {
    amount: NEEDS_OF.test(amount) ? `${amount} of` : amount,
    name: amount === 'a few' || amount === 'a couple of' ? pluralizeName(name, 2) : name,
    // "for rolling" carries on the phrase; anything else is an aside.
    rest: !rest ? '' : /^(?:for|to) /i.test(rest) ? ` ${rest}` : `, ${rest}`,
  };
}
