import { decode } from 'html-entities';

// A bot check sometimes arrives as an ordinary successful page. It is only ever
// asked of a page that held no recipe.

const TITLE = /^\s*(?:checking (?:if |that )?(?:your browser|the site connection)|just a moment\b(?=\W*$)|attention required|are you (?:a )?(?:human|robot)|(?:please )?verify (?:that )?you(?: are|'re) (?:a )?human|.*security (?:check|checkpoint)\s*$|access denied|captcha\b)/i;
const WORDS = /verify(?:ing)? (?:that )?you(?: are|'re) (?:a )?human|checking your browser|complete the captcha|are you a robot|press (?:and|&) hold|unusual traffic from your/i;
// A check says a few lines. A page about something says far more.
const ALL_BUT_EMPTY = 1000;

export function looksLikeBotCheck(html: string): boolean {
  const title = /<title[^>]*>([^<]{0,1000})/i.exec(html)?.[1] ?? '';
  if (TITLE.test(decode(title).replace(/\s+/g, ' ').trim())) return true;
  const words = html.slice(0, 500_000).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return words.length < ALL_BUT_EMPTY && WORDS.test(words);
}
