import assert from 'node:assert/strict';
import test from 'node:test';

import { AISLES, aisleFor } from './aisles.ts';

test('the aisles are the thirteen store aisles, in the standard order', () => {
  assert.deepEqual(AISLES.map(aisle => aisle.label), [
    'Produce', 'Meat & Seafood', 'Dairy & Eggs', 'Bakery', 'Pantry / Grains & Pasta', 'Baking & Spices',
    'Canned & Jarred Goods', 'Condiments & Sauces', 'Frozen Foods', 'Beverages', 'Snacks',
    'Household & Personal Care', 'Miscellaneous',
  ]);
});

const EXPECTED: [string, string][] = [
  ['banana', 'produce'], ['Bananas', 'produce'], ['tomatoes', 'produce'], ['strawberries', 'produce'], ['2 ripe Avocados', 'produce'],
  ['bell pepper', 'produce'], ['red bell peppers', 'produce'], ['green onions', 'produce'], ['fresh basil', 'produce'],
  ['chicken thighs', 'meat'], ['salmon', 'meat'], ['ground beef', 'meat'],
  ['milk', 'dairy'], ['eggs', 'dairy'], ['cheddar cheese', 'dairy'], ['butter', 'dairy'], ['sour cream', 'dairy'], ['chocolate milk', 'dairy'],
  ['sourdough bread', 'bakery'], ['bagels', 'bakery'],
  ['spaghetti', 'pantry'], ['rice', 'pantry'], ['egg noodles', 'pantry'], ['rolled oats', 'pantry'],
  ['black pepper', 'baking'], ['pepper', 'baking'], ['flour', 'baking'], ['bread flour', 'baking'], ['brown sugar', 'baking'], ['onion powder', 'baking'], ['dried basil', 'baking'],
  ['coconut milk', 'canned'], ['tomato sauce', 'canned'], ['chicken stock', 'canned'], ['chickpeas', 'canned'], ['canned peaches', 'canned'],
  ['peanut butter', 'condiments'], ['olive oil', 'condiments'], ['ketchup', 'condiments'], ['soy sauce', 'condiments'],
  ['ice cream', 'frozen'], ['frozen peas', 'frozen'], ['frozen strawberries', 'frozen'],
  ['orange juice', 'beverages'], ['coffee', 'beverages'], ['sparkling water', 'beverages'],
  ['crisps', 'snacks'], ['milk chocolate', 'snacks'], ['peanut butter cookies', 'snacks'],
  ['toilet paper', 'household'], ['dish soap', 'household'], ['toothpaste', 'household'], ['cat food', 'household'],
  ['birthday candles', 'household'], ['gizmo', 'misc'], ['', 'misc'], ['pineapple', 'produce'], ['buttermilk', 'dairy'], ['licorice', 'snacks'],
  ['peppers', 'produce'], ['red peppers', 'produce'], ['bay leaves', 'baking'], ['tinned peaches', 'canned'],
];

test('the built-in word list picks the aisle', () => {
  assert.deepEqual(EXPECTED.map(([name]) => [name, aisleFor(name)]), EXPECTED);
});

test('only whole words match', () => {
  for (const name of ['hammock', 'eggplantish', 'riced', 'oilcloth']) assert.equal(aisleFor(name), 'misc', name);
});
