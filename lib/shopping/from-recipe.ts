// What a recipe would put on the shopping list at the size chosen, and which of it is a pantry
// staple. Pure: nothing here writes anything.
import { CONTAINER } from '../scale.ts';
import { scaledLines, scaledLinked, scaledReading, type Linked } from '../scaled-recipe.ts';
import { isHeading, type Reading } from '../recipe-reading/shape.js';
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
      return candidate(recipe, ingredient.name, rows[index].amount ?? '', measured(value * factor, unit === 'each' ? '' : unit, system));
    });
  }
  const { reading } = content;
  // With no reading a line is all there is: it goes on as it is said, and is never added up.
  if (!reading) {
    return scaledLines(content.ingredients, factor, system).split('\n').map(line => line.trim())
      .filter(line => line && !line.endsWith(':')).map(line => candidate(recipe, line, '', null));
  }
  const rows = scaledReading(reading, factor, system).ingredients;
  return reading.ingredients.flatMap((ingredient, index) => {
    if (isHeading(ingredient) || !rows[index].name.trim()) return [];
    const { quantity, unit } = ingredient;
    const row = rows[index];
    // Which can or packet it is matters in the shop, so its size stays with the name.
    const name = CONTAINER.test(unit ?? '') && row.notes ? `${row.name} (${row.notes})` : row.name;
    const measure = quantity === null ? { quantity: 0, unit: '' } : measured(quantity * factor, unit ?? '', system);
    return [candidate(recipe, name, row.amount ?? '', measure)];
  });
}

// The amount a written line opens with, so that "1 tsp salt" can be compared as "salt".
const OPENING = /^[\d\s½¼¾⅓⅔⅛⅜⅝⅞.,/+–-]*(?:(?:fl\.? oz|teaspoons?|tsps?|tablespoons?|tbsps?|cups?|ounces?|oz|pounds?|lbs?|grams?|g|kg|ml|litres?|liters?|l|cloves?|cans?|pinch(?:es)?|dash(?:es)?)\b\.?\s+(?:of\s+)?)?/i;

/**
 * Whether an item is one of the pantry staples. The whole name has to match, so that "butter"
 * does not stand for "peanut butter"; a size in brackets or a note after a comma does not count.
 */
export function isStaple(item: Pick<ShoppingItem, 'name' | 'quantity'>, staples: readonly { name: string }[]): boolean {
  const bare = item.name.replace(/\([^)]*\)/g, ' ').split(',')[0];
  const name = sameName(item.quantity === undefined ? bare.trim().replace(OPENING, '') : bare);
  return staples.some(staple => sameName(staple.name) === name);
}
