import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleAmount, scaleLine, seasonNote } from '../../../../../lib/scale.ts';

const said = (quantity: number, unit: string, factor: number) => scaleAmount(quantity, unit, factor).text;

test('Cups stay cups at any size: nothing steps up to pints, quarts or gallons.', () => {
  assert.deepEqual([said(1, 'cup', 2), said(1, 'cup', 4), said(4, 'cup', 4)], ['2 cups', '4 cups', '16 cups']);
});

test('A scaled amount is said in the largest cup measure, then tablespoons, then teaspoons, and never in more than two.', () => {
  assert.equal(said(3, 'teaspoon', 1), '1 tablespoon');
  assert.deepEqual([4, 8, 12, 16].map(spoons => said(spoons, 'tablespoon', 1)), ['¼ cup', '½ cup', '¾ cup', '1 cup']);
  assert.equal(said(3, 'tablespoon', 3), '½ cup + 1 tablespoon');
  assert.equal(said(2.25, 'tablespoon', 3), '6½ tablespoons + ¾ teaspoon');
});

test('Sixteen ounces and more are said in pounds and ounces: 1 lb 4 oz.', () => {
  assert.equal(said(10, 'oz', 2), '1 lb 4 oz');
});

test('More than doubled, seasonings say season to taste, and eggs come in halves.', () => {
  assert.deepEqual([seasonNote('salt', 2), seasonNote('salt', 2.5)], [null, 'season to taste']);
  assert.equal(scaleLine('1 egg', 1.5), '1½ eggs');
});
