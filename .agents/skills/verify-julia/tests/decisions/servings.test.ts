import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleAmount, scaleLine, seasonNote } from '../../../../../lib/scale.ts';
import { scaledCookStep } from '../../../../../lib/scaled-recipe.ts';

const said = (quantity: number, unit: string, factor: number) => scaleAmount(quantity, unit, factor).text;

test('Cups stay cups at any size: nothing steps up to pints, quarts or gallons.', () => {
  assert.deepEqual([said(1, 'cup', 2), said(1, 'cup', 4), said(4, 'cup', 4)], ['2 cups', '4 cups', '16 cups']);
});

test('A scaled amount is said in the largest cup measure, then tablespoons, then teaspoons, and never in more than two.', () => {
  assert.equal(said(3, 'teaspoon', 1), '1 tablespoon');
  assert.deepEqual([4, 8, 12, 16].map(spoons => said(spoons, 'tablespoon', 1)), ['¼ cup', '½ cup', '¾ cup', '1 cup']);
  assert.equal(said(3, 'tablespoon', 3), '½ cup + 1 tablespoon');
  assert.equal(said(2.25, 'tablespoon', 3), '6½ tablespoons + ¾ teaspoon');
  assert.equal(said(3, 'tablespoon', 2.25), '6½ tablespoons + ¾ teaspoon');
  assert.equal(said(3, 'tbsp', 3), '½ cup + 1 Tbsp');
  assert.equal(said(2, 'tsp', 2), '1 Tbsp + 1 tsp');
  assert.equal(said(0.25, 'cup', 0.5), '2 tablespoons');
  // From a cup up, cups lead; what would take a third measure rounds to the nearest, a tie upward.
  assert.equal(said(17.25, 'tablespoon', 1), '1 cup + 1½ tablespoons');
  assert.equal(said(1, 'cup', 1.1), '1 cup + 1½ tablespoons');
});

test('Sixteen ounces and more are said in pounds and ounces: 1 lb 4 oz.', () => {
  assert.deepEqual([said(8, 'oz', 2), said(10, 'oz', 2)], ['1 lb', '1 lb 4 oz']);
});

test('More than doubled, seasonings say season to taste.', () => {
  assert.deepEqual([seasonNote('salt', 2), seasonNote('salt', 2.5)], [null, 'season to taste']);
});

// Todd, 29 Dec 2026: "round to the nearest whole egg".
test('When the servings change, eggs, yolks and whites are whole: the nearest, a half rounds up, never less than one.', () => {
  assert.deepEqual([0.25, 0.5, 1.25, 1.5, 2.5].map(factor => scaleLine('1 egg', factor)), ['1 egg', '1 egg', '1 egg', '2 eggs', '3 eggs']);
  assert.deepEqual([scaleLine('3 egg yolks', 0.5), scaleLine('2 large egg whites', 1.25)], ['2 egg yolks', '3 large egg whites']);
  // At the recipe's own size, and for other counted things, a half stays.
  assert.deepEqual([scaleLine('½ egg', 1), scaleLine('1 onion', 0.5), scaleLine('1 onion', 1.5)], ['½ egg', '½ onion', '1½ onions']);
});

test('Scaling changes ingredient amounts, never the numbers written inside a step.', () => {
  const instruction = 'Whisk 2 eggs into 1 cup of milk and rest 10 minutes.';
  const { pieces } = scaledCookStep({ ingredients: '2 eggs\n1 cup milk', steps: instruction }, { id: 'written-0', instruction }, 2);
  assert.deepEqual(pieces, [{ text: instruction }]);
});
