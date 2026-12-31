// "1 2.5-inch piece ginger" doubled is two pieces of ginger, not two gingers.
import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from './scale.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import type { Reading } from './recipe-reading/shape.js';
import { itemsFromRecipe } from './shopping/from-recipe.ts';
import { combine } from './shopping/list.ts';

const line = '1 2.5-inch piece ginger';
const steps = 'Grate the ginger.';
// A reading has no "piece" unit, so the words arrive in the row's notes.
const reading: Reading = {
  version: 1,
  ingredients: [{ id: 'g', line: 0, quantity: 1, unit: null, name: 'ginger', notes: '2.5-inch piece, peeled' }],
  steps: [{ line: 0, uses: [{ ingredientId: 'g', share: 1 }] }],
};
const content = { kind: 'written' as const, ingredients: line, steps, reading };

test('a line’s plural goes on "piece", not on what the piece is of', () => {
  assert.equal(scaleLine(line, 2), '2 2.5-inch pieces ginger');
  assert.equal(scaleLine(line, 0.5), '½ 2.5-inch piece ginger');
  assert.equal(scaleLine('2 2.5-inch pieces ginger', 2), '4 2.5-inch pieces ginger');
  assert.equal(scaleLine(line, 1), line);
});

test('a read row, cook mode and the shopping list say pieces too', () => {
  const [row] = scaledReading(reading, 2, 'written', line).ingredients;
  assert.deepEqual([row.amount, row.name, row.notes], ['2 2.5-inch pieces', 'ginger', 'peeled']);
  const cooked = scaledCookStep(content, { id: 'written-0', instruction: steps }, 2);
  assert.equal(cooked.pieces.map(piece => piece.amount ?? piece.text).join('|'), 'Grate |2 2.5-inch pieces|ginger.');
  const items = itemsFromRecipe({ id: 'r', title: 'Curry', content }, 2);
  assert.deepEqual([items[0].name, items[0].amount, items[0].quantity], ['ginger', '2 2.5-inch pieces', 2]);
  const added = items.map((item, index) => ({ ...item, id: `${index}`, done: false, createdAt: '2026-12-30' }));
  assert.equal(combine([...added, { ...added[0], id: 'again' }])[0].name, 'ginger');
  // At the recipe's own size the row is as it was read.
  assert.deepEqual(scaledReading(reading, 1).ingredients.map(one => [one.amount, one.name, one.notes]), [['1', 'ginger', '2.5-inch piece, peeled']]);
});
