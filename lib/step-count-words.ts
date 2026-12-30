// Cook mode puts an amount in front of the step's own word, so "Beat the egg"
// would read "2 egg". This makes that one word agree with the number, for
// display only. Every other word of the step stays as written.

import { agreeWord, numberOf } from './scale.ts';

type Piece = { text?: string; amount?: string; after?: boolean; key?: string };

// A bare number counts the thing itself: "2", "1½", "2-3". "2 cups" does not.
const ONE_NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d[\d,]*(?:\.\d+)?\s*[½¼¾⅓⅔⅛⅜⅝⅞]?|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const COUNT = new RegExp(`^(?:${ONE_NUMBER}\\s*(?:-|–|to|or)\\s*)?(${ONE_NUMBER})$`);

// What may follow the word when it is the thing counted. Anything else may make
// it part of another name, as in "egg wash" or "onion rings", which is left alone.
const ENDS_NAME = /^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|onto|with|then|till|over|under|at|for|from|of|off|out|up|down|as|if|so|while|before|after|by|around|between|through|together|well|one|a|an|the|is|are|was|were|back|aside|again|small|fine|thin|lengthwise|crosswise|flat|open|apart|halfway|very|just|until|too|also|first|now|once|only|straight|right|quite|all|more|still|even|briefly|hard|\p{L}+ly)(?![\p{L}'’-]))/iu;

// Words whose final "s" is no plural, and singulars the general rule misses.
const NOT_PLURAL = /(?:ss|us|is)$/i;
const SINGULAR: [RegExp, string][] = [[/(lea|loa|hal)ves$/i, '$1f'], [/(cook|browni|pi|chill|veggi)es$/i, '$1e']];

function agreed(word: string, quantity: number): string {
  if (NOT_PLURAL.test(word)) return word;
  if (quantity > 1) return agreeWord(word, quantity);
  const irregular = SINGULAR.find(([plural]) => plural.test(word));
  return irregular ? word.replace(...irregular) : agreeWord(word, quantity);
}

/** `pieces` with the word after each counted amount made singular or plural. */
export function agreeCounts<T extends Piece>(pieces: T[]): T[] {
  return pieces.map((piece, i) => {
    const before = pieces[i - 1];
    // An amount in brackets follows the word, and that sentence reads as written.
    if (piece.text === undefined || !before?.amount || before.after) return piece;
    const count = COUNT.exec(before.amount);
    if (!count) return piece;
    const name = before.key!.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    const found = new RegExp(`\\b${name}(?:e?s)?\\b`, 'i').exec(piece.text);
    if (!found) return piece;
    const end = found.index + found[0].length;
    if (!ENDS_NAME.test(piece.text.slice(end))) return piece;
    const word = /[\p{L}]+$/u.exec(found[0])?.[0];
    if (!word) return piece;
    return { ...piece, text: piece.text.slice(0, end - word.length) + agreed(word, numberOf(count[1])) + piece.text.slice(end) };
  });
}
