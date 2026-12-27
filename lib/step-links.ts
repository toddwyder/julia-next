// Which ingredients each step uses after an edit, and how much of each. A step
// whose sentences about an ingredient are as they were keeps what Julia read.
// Otherwise the new words decide: a stated or named part, all that is left, or
// no amount where the step only dusts, greases or serves with it.

import { parseAmount } from './import-review.js';
import { isHeading, type ReadIngredient, type ReadStep } from './recipe-reading/shape.js';
import { namedIngredients } from './step-amounts.js';

type Use = ReadStep['uses'][number];
/** A share of the whole, null for no amount, or 'rest' for whatever the other steps leave. */
type Amount = number | null | 'rest';
export type EditedStep = { words: string; original: string; uses: Use[] };
type Mention = { id: string; from: number; to: number };

/** Where a text names ingredients, the longest name winning where two overlap. */
function mentions(text: string, ingredients: ReadIngredient[]): Mention[] {
  const rows = ingredients.filter(item => item.name && !isHeading(item)).map(item => ({ ingredientId: item.id, name: item.name, amount: '' }));
  const found: Mention[] = [];
  for (const { key, id } of namedIngredients(rows)) {
    const pattern = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?:e?s)?\\b`, 'gi');
    for (const match of text.matchAll(pattern)) {
      const [from, to] = [match.index, match.index + match[0].length];
      if (!found.some(other => from < other.to && to > other.from)) found.push({ id: id as string, from, to });
    }
  }
  return found;
}

const names = (text: string, ingredients: ReadIngredient[]) => new Set(mentions(text, ingredients).map(mention => mention.id));

/** The sentences of a step that name the ingredient, by its old name or its new one. */
function sentencesAbout(text: string, id: string, ingredients: ReadIngredient[][]): string {
  return text.split(/(?<=[.!?])\s+/).map(sentence => sentence.trim())
    .filter(sentence => ingredients.some(list => names(sentence, list).has(id))).join('\n');
}

// Dusting or greasing with something, or serving with it, uses no measured amount.
const DUSTS_BEFORE = /\b(?:dust|dusting|grease|greasing|garnish|garnishing)\b(?:(?!\b(?:and|add|stir|mix|fold|pour|whisk|beat)\b).)*$/i;
const MORE_BEFORE = /\b(?:more|extra|additional|some|a little|a bit of|a splash of|a pinch of)\s+(?:of\s+)?(?:the\s+)?(?:[\w-]+\s+)?$/i;
const SERVES_AFTER = /^\s*(?:for\s+(?:dusting|greasing|serving|garnish\w*)|to\s+(?:dust|serve|taste|grease|garnish)|as needed|if needed)\b/i;
// "Flour the surface", "butter the pan": the ingredient's name as what to do.
const VERB_BEFORE = /(?:^|\b(?:lightly|generously|and)\s+)$/i;
const VERB_AFTER = /^\s+(?:the|a|your)\s+(?:[\w-]+\s+)?(?:surface|counter|board|pan|tin|table|dish|sheet|worktop)\b/i;

const PARTS: [RegExp, number][] = [
  [/\bhalf\b/i, 1 / 2], [/\bthree[ -]quarters\b/i, 3 / 4], [/\btwo[ -]thirds\b/i, 2 / 3],
  [/\b(?:a|one)\s+quarter\b/i, 1 / 4], [/\b(?:a|one)\s+third\b/i, 1 / 3],
];
const PART_REACH = /(?:\s+of)?(?:\s+(?:the|your))?(?:\s+[\w-]+)?\s+$/;
const NUMBER = '(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?\\s*[¼½¾⅓⅔⅛⅜⅝⅞]?|[¼½¾⅓⅔⅛⅜⅝⅞])';
const COUNTED = new RegExp(`${NUMBER}\\s*(?:(?:large|small|medium|ripe|whole)\\s+)?$`, 'i');
const MEASURED = new RegExp(`${NUMBER}\\s*([a-z]+)\\.?\\s+(?:of\\s+)?(?:the\\s+)?(?:[\\w-]+\\s+)?$`, 'i');
const oneOf = (unit: string) => unit.toLowerCase().replace(/(?:es|s)$/, '');

/** What one mention says of the amount. */
function amountAt(words: string, { from, to }: Mention, ingredient: ReadIngredient): Amount {
  const before = words.slice(0, from).split(/[.!?;,]|\bthen\b/i).at(-1)!.trimStart();
  const after = words.slice(to);
  if (DUSTS_BEFORE.test(before) || MORE_BEFORE.test(before) || SERVES_AFTER.test(after)
    || (VERB_BEFORE.test(before) && VERB_AFTER.test(after))) return null;
  for (const [word, share] of PARTS) {
    const found = word.exec(before);
    if (found && new RegExp(`^${PART_REACH.source}`).test(before.slice(found.index + found[0].length))) return share;
  }
  const { quantity, unit } = ingredient;
  if (quantity !== null) {
    const stated = unit === null ? COUNTED.exec(before)?.[1] : (match => (match && oneOf(match[2]) === oneOf(unit) ? match[1] : undefined))(MEASURED.exec(before));
    const number = stated === undefined ? undefined : parseAmount(stated);
    if (number) return Math.min(1, number / quantity);
  }
  return 'rest';
}

/** What a step's words say it takes of an ingredient: the first mention that takes any. */
function amountIn(words: string, ingredient: ReadIngredient, ingredients: ReadIngredient[]): Amount {
  return mentions(words, ingredients).filter(mention => mention.id === ingredient.id)
    .map(mention => amountAt(words, mention, ingredient)).find(amount => amount !== null) ?? null;
}

export function linkSteps(steps: EditedStep[], before: ReadIngredient[], after: ReadIngredient[]): Use[][] {
  const live = new Map(after.filter(item => !isHeading(item)).map(item => [item.id, item]));
  const old = new Set(before.map(item => item.id));
  // Each step's uses in the order it had them. `settled` ones are as Julia read them.
  const slots = steps.map(({ words, original, uses }) => {
    const then = names(original, before);
    const now = names(words, after);
    const stillOld = names(words, before);
    const used = new Set(uses.map(use => use.ingredientId));
    const gained = [...now].filter(id => !used.has(id) && (!old.has(id) || !then.has(id)));
    return [
      ...uses.filter(({ ingredientId: id }) => live.has(id) && !(then.has(id) && !stillOld.has(id) && !now.has(id))).map(use => {
        const id = use.ingredientId;
        const settled = sentencesAbout(original, id, [before]) === sentencesAbout(words, id, [before, after]);
        return { ingredientId: id, settled, amount: (settled ? use.share : amountIn(words, live.get(id)!, now.has(id) ? after : before)) as Amount };
      }),
      ...gained.map(id => ({ ingredientId: id, settled: false, amount: amountIn(words, live.get(id)!, after) })),
    ];
  });

  const taken = new Map<string, number>();
  const take = (id: string, share: number | null) => taken.set(id, (taken.get(id) ?? 0) + (share ?? 0));
  // What is settled or named is taken first, so "the rest" is what those leave.
  for (const { ingredientId, amount } of slots.flat()) if (amount !== 'rest') take(ingredientId, amount);
  return slots.map(step => step.map(({ ingredientId, amount }) => {
    if (amount !== 'rest') return { ingredientId, share: amount };
    const left = 1 - (taken.get(ingredientId) ?? 0);
    const share = left > 0.001 ? Math.min(1, left) : null;
    take(ingredientId, share);
    return { ingredientId, share };
  }));
}
