// What a recipe would put on the shopping list at the size chosen, and which of it is a pantry
// staple. Pure: nothing here writes anything.
import { CONTAINER, isEgg, wholeEggs } from '../scale.ts';
import { scaledLines, scaledLinked, scaledReading, type Linked } from '../scaled-recipe.ts';
import { isHeading, type Reading } from '../recipe-reading/shape.js';
import { shownReading } from '../shown-reading.ts';
import { OUNCE_G, TEASPOON_ML, unitOf, type System } from '../units.ts';
import { aisleFor } from './aisles.ts';
import { MAX_NAME, sameName, type ShoppingItem } from './list.ts';

export type Addable = {
  id: string; title: string;
  content: ({ kind: 'linked' } & Linked) | { kind: 'written'; ingredients: string; reading?: Reading };
};
/** An item still to be given its id and day, once the person says to add it. */
export type Candidate = Omit<ShoppingItem, 'id' | 'done' | 'createdAt'>;

const MAX_AMOUNT = 200;
const MAX_UNIT = 40;

/** The number an amount is added up by, in the units the person chose to read. */
function measured(quantity: number, unit: string, system: System) {
  const from = unitOf(unit);
  if (from && system === 'metric') return { quantity: quantity * from.size, unit: from.kind === 'volume' ? 'ml' : 'g' };
  if (from?.of === 'metric' && system === 'imperial') {
    return from.kind === 'volume' ? { quantity: quantity * from.size / TEASPOON_ML, unit: 'tsp' } : { quantity: quantity * from.size / OUNCE_G, unit: 'oz' };
  }
  return { quantity, unit: unit.slice(0, MAX_UNIT) };
}

/** `quantity` of `name` at `factor` times the recipe; eggs are bought whole, as they are shown. */
function times(name: string, quantity: number, unit: string, factor: number): number {
  return factor !== 1 && (unit === '' || unit === 'each') && isEgg(name) ? wholeEggs(quantity * factor) : quantity * factor;
}

function candidate(recipe: Addable, name: string, amount: string, measure: { quantity: number; unit: string } | null): Candidate {
  const said = name.trim().slice(0, MAX_NAME).trim();
  return {
    name: said, aisle: aisleFor(said), recipeId: recipe.id, recipe: recipe.title,
    ...(amount ? { amount: amount.slice(0, MAX_AMOUNT) } : {}),
    ...(measure && Number.isFinite(measure.quantity) ? measure : {}),
  };
}

/** The recipe's ingredients as list items, with the amounts the recipe screen shows. */
export function itemsFromRecipe(recipe: Addable, factor: number, system: System = 'written'): Candidate[] {
  const { content } = recipe;
  if (content.kind === 'linked') {
    const rows = scaledLinked(content, factor, system).ingredients;
    return content.ingredients.map((ingredient, index) => {
      const { amount } = ingredient;
      if ('text' in amount) return candidate(recipe, ingredient.name, amount.text, null);
      const { value, unit } = system === 'metric' && amount.metric && unitOf(amount.us.unit) ? amount.metric : amount.us;
      return candidate(recipe, ingredient.name, rows[index].amount ?? '', measured(times(ingredient.name, value, unit, factor), unit === 'each' ? '' : unit, system));
    });
  }
  const { reading } = content;
  // With no reading a line is all there is: it goes on as it is said, and is never added up.
  if (!reading) {
    return scaledLines(content.ingredients, factor, system).split('\n').map(line => line.trim())
      .filter(line => line && !line.endsWith(':')).map(line => candidate(recipe, line, '', null));
  }
  const shown = shownReading(reading, content.ingredients);
  // The list says millilitres where the page estimates a weight, as it did before.
  const rows = scaledReading(reading, factor, system, content.ingredients, false).ingredients;
  return reading.ingredients.flatMap((ingredient, index) => {
    if (isHeading(ingredient) || !rows[index].name.trim()) return [];
    // A counting word found in the note is said, and changes nothing about which rows join; fluid
    // ounces do, since a volume is not added to a weight.
    const { quantity, unit } = shown.ingredients[index];
    const row = rows[index];
    // Which can or packet it is matters in the shop, so its size stays with the name.
    // Where the page counts a part, "8 mint leaves", the list keeps the plant's name, so that the same
    // rows join, and says the part with the amount.
    const part = shown.ingredients[index].name !== ingredient.name;
    const name = part ? ingredient.name : CONTAINER.test(ingredient.unit ?? '') && row.notes ? `${row.name} (${row.notes})` : row.name;
    const measure = quantity === null ? { quantity: 0, unit: '' } : measured(times(ingredient.name, quantity, unit ?? '', factor), unit ?? '', system);
    return [candidate(recipe, name, part && row.amount ? `${row.amount} ${row.name.split(' ').at(-1)}` : row.amount ?? '', measure)];
  });
}

// The amount a written line opens with, so that "1 tsp salt" can be compared as "salt". A number
// is an amount only before a space or a unit: the "00" of "00 flour" and "2%" are part of the name.
const NUMBER = String.raw`(?:(?!0\d)(?:\d+(?:[.,/]\d+)*|\.\d+)(?:\s*[½¼¾⅓⅔⅛⅜⅝⅞])?|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const UNIT = String.raw`(?:fl\.? oz|teaspoons?|tsps?|tablespoons?|tbsps?|cups?|ounces?|oz|pounds?|lbs?|grams?|g|kg|ml|litres?|liters?|l|cloves?|cans?|pinch(?:es)?|dash(?:es)?)\b`;
const OPENING = new RegExp(String.raw`^[\s+–-]*(?:${NUMBER}(?:\s*[+–-]\s*${NUMBER}|\s+${NUMBER})*(?:\s+|(?=${UNIT})))?(?:${UNIT}\.?\s+(?:of\s+)?)?`, 'i');

type Named = Pick<ShoppingItem, 'name' | 'quantity'>;

/** The name a line wrote, which is what the pantry icon keeps: without the amount an unread line opens with. */
export function stapleName(item: Named): string {
  const name = item.name.trim();
  return item.quantity === undefined ? name.replace(OPENING, '') || name : name;
}

/**
 * The pantry staples an item is one of. The whole name has to match, so that "butter" does not
 * stand for "peanut butter"; a size in brackets or a note after a comma does not count.
 */
export function matchingStaples<S extends { name: string }>(item: Named, staples: readonly S[]): S[] {
  const written = stapleName(item);
  const bare = item.name.replace(/\([^)]*\)/g, ' ').split(',')[0].trim();
  const names = [written, stapleName({ ...item, name: bare })].map(sameName);
  return staples.filter(staple => names.includes(sameName(staple.name)));
}

export const isStaple = (item: Named, staples: readonly { name: string }[]): boolean => matchingStaples(item, staples).length > 0;
