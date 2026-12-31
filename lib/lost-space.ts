// Web pages and scans often lose the space in "1 1/2", and "11/2 cups" then scales as five
// and a half. Every way a recipe comes in reads it through here, so the space is put back once,
// before the review screen, the AI, the library, the shopping list or scaling see the words.

import * as recipeImport from './recipe-import.js';
import type { Draft } from './recipe-import.js';

export type ReadDraft = Draft & { lostSpaces?: number };

// A top number whose last digit makes a kitchen fraction with the bottom one, after a whole
// number: "11/2" is 1 1/2 and "101/2" is 10 1/2, while "15/16" and "5/4" are left alone.
const LOST = String.raw`(?<![\d/⁄]|\d[.,])([1-9]\d*)(?:([1])[/⁄]([2348])|([2])[/⁄]([348])|([3])[/⁄]([48])|([4-7])[/⁄](8))(?![\d/⁄]|[.,]\d)`;
// Web addresses are matched first, whole, so that nothing inside one is touched.
const ADDRESS = String.raw`((?:https?://|www\.)\S+)`;
// In a step "12/3" may be a date, so only an amount that a measure follows is repaired there.
const MEASURE = '(?:cups?|c|tablespoons?|tbsps?|tbs|tbl|teaspoons?|tsps?|pounds?|lbs?|ounces?|oz|fl\\.? ?oz|fluid ounces?|pints?|pts?|quarts?|qts?|gallons?|grams?|g|kg|kilograms?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|inch(?:es)?|cm|sticks?|cans?|cloves?|pinch(?:es)?|minutes?|mins?|hours?|hrs?)';
// Also the first of a range: "11/2 to 2 cups".
const MEASURED = String.raw`(?=(?:\s?(?:-|–|to|or)\s?[\d½¼¾⅓⅔ /⁄]{1,9})?[\s-]?${MEASURE}(?![\p{L}]))`;

const IN_INGREDIENTS = new RegExp(`${ADDRESS}|${LOST}`, 'giu');
const IN_STEPS = new RegExp(`${ADDRESS}|${LOST}${MEASURED}`, 'giu');

function repair(text: string, pattern: RegExp) {
  let count = 0;
  const repaired = text.replace(pattern, (found: string, address: string | undefined, whole: string, ...parts: unknown[]) => {
    if (address) return found;
    count += 1;
    const [top, bottom] = parts.slice(0, 8).filter(Boolean);
    return `${whole} ${top}/${bottom}`;
  });
  return { text: repaired, count };
}

export function withLostSpaces(draft: Draft): ReadDraft {
  const ingredients = repair(draft.ingredients, IN_INGREDIENTS);
  const steps = repair(draft.steps, IN_STEPS);
  const lostSpaces = ingredients.count + steps.count;
  return lostSpaces ? { ...draft, ingredients: ingredients.text, steps: steps.text, lostSpaces } : draft;
}

export const readRecipeText = (text: unknown): ReadDraft => withLostSpaces(recipeImport.readRecipeText(text));

export function readRecipePage(html: string, url: string): { kind: 'recipe'; draft: ReadDraft } | { kind: 'none' } {
  const read = recipeImport.readRecipePage(html, url);
  return read.kind === 'recipe' ? { kind: 'recipe', draft: withLostSpaces(read.draft) } : read;
}
