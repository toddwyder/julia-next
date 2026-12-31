// A line such as "2 cups + 2 tablespoons flour" gives one amount, and the AI splits it differently
// from one reading to the next: 2 cups with the rest in a note, the spoons alone, the rest left
// out, or 2.125 cups. So the line decides, as the reading comes from the AI. It is not applied to a
// saved reading, which would undo an amount the person changed on the review screen.

import { mixedOpening, withoutParts } from '../scale.ts';
import { isHeading, type Reading } from './shape.js';
import { flagsFor } from './validate.js';

/** `reading` of `ingredientsText`, with every mixed amount said whole. */
export function wholeAmounts(reading: Reading, ingredientsText: string): Reading {
  const lines = ingredientsText.split('\n');
  return {
    ...reading,
    ingredients: reading.ingredients.map(ingredient => {
      const mixed = isHeading(ingredient) ? null : mixedOpening(lines[ingredient.line]);
      if (!mixed) return ingredient;
      const { quantity, unit } = mixed;
      return {
        ...ingredient, quantity, unit,
        name: withoutParts(ingredient.name, mixed) ?? ingredient.name,
        notes: ingredient.notes && withoutParts(ingredient.notes, mixed),
      };
    }),
  };
}

/** `flagsFor`, without the flag for a whole amount: 2.125 is not a number "2 cups + 2 tablespoons" has. */
export function readingFlags(reading: Reading, text: { ingredients: string; steps: string }) {
  const lines = text.ingredients.split('\n');
  const quantities = new Map(reading.ingredients.map(({ line, quantity }) => [line, quantity]));
  return flagsFor(reading, text).filter(flag => {
    const mixed = flag.list === 'ingredients' && flag.text.startsWith('The amount ') && mixedOpening(lines[flag.line]);
    return !mixed || Math.abs(mixed.quantity - (quantities.get(flag.line) ?? 0)) > mixed.quantity / 100;
  });
}
