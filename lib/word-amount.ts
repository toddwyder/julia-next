// An AI reading has no number for "a little flour for rolling", so those words arrive in the
// row's notes. This takes them back out, so the row can say them where a cook does.

import { pluralizeName } from './recipe-reading/pluralize.js';

const MEASURE = '(?:pinch(?:es)?|dash(?:es)?|handfuls?|smidg[eo]ns?|splash(?:es)?|drizzles?|squeezes?|sprinkles?|knobs?|drops?)';
const LEAD = new RegExp(`^((?:(?:a few|a couple of|an?) )?${MEASURE}(?: of)?|a little(?: bit of| of)?|a bit(?: of)?|a few|a couple of|some)(?![\\w-])[\\s,]*(.*)$`, 'i');
// "pinch", as a reading may note it, is said "a pinch of"; "pinches" stands as it is.
const BARE_ONE = /^(?:pinch|dash|handful|smidg[eo]n|splash|drizzle|squeeze|sprinkle|knob|drop)(?: of)?$/;
const NEEDS_OF = new RegExp(`(?:${MEASURE}|a bit)$`, 'i');
// The same words further along, or behind their size: "optional, pinch, to taste", "big pinch".
// Only a part that is nothing but the amount, so "or a squeeze of lemon" stays where it is.
const PART = new RegExp(`^(?:(an?) )?((?:(?:very )?(?:small|big|large|generous|good|tiny|healthy|scant|heaping) )?)(${MEASURE}|a little|a bit)(?: of)?( to taste)?$`, 'i');

/** The first part of the notes that is an amount on its own, as words, and what is left of them. */
function laterAmount(notes: string): { words: string; rest: string } | null {
  if (notes.includes('(')) return null;
  const parts = notes.split(/\s*[,;:]\s*/);
  for (const [index, part] of parts.entries()) {
    const found = PART.exec(part);
    if (!found) continue;
    const [, article, size, measure, taste] = found;
    const said = measure.toLowerCase();
    const one = !said.endsWith('s') && !said.startsWith('a ');
    const words = `${article || one ? 'a ' : ''}${size}${said}`.toLowerCase();
    return { words, rest: [...parts.slice(0, index), ...parts.slice(index + 1), ...(taste ? ['to taste'] : [])].join(', ') };
  }
  return null;
}

/** The row's words as one phrase, or null where the notes hold no word amount. */
export function wordAmount(name: string, notes: string | null | undefined): { amount: string; name: string; rest: string } | null {
  const trimmed = notes?.trim() ?? '';
  const lead = LEAD.exec(trimmed);
  const later = lead ? null : laterAmount(trimmed);
  if (!lead && !later) return null;
  const [words, rest] = lead ? [lead[1], lead[2]] : [later!.words, later!.rest];
  const said = words.toLowerCase();
  const amount = BARE_ONE.test(said) ? `a ${said}` : said;
  // A handful holds several berries or leaves.
  const several = amount === 'a few' || amount === 'a couple of' || later && amount.endsWith('handful') && /(?:berry|leaf)$/i.test(name);
  return {
    amount: NEEDS_OF.test(amount) ? `${amount} of` : amount,
    name: several ? pluralizeName(name, 2) : name,
    // "for rolling" carries on the phrase; anything else is an aside.
    rest: !rest ? '' : /^(?:for|to) /i.test(rest) ? ` ${rest}` : `, ${rest}`,
  };
}
