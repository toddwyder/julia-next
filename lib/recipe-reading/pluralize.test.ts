import test from 'node:test';
import assert from 'node:assert/strict';

import { readingAmounts } from '../recipe-display.js';
import { pluralizeName } from './pluralize.js';

test('a counted name reads as more than one', () => {
  for (const [name, quantity, shown] of [
    ['egg', 2, 'eggs'], ['banana', 1, 'banana'], ['carrot', 3, 'carrots'], ['tomato', 2, 'tomatoes'], ['leaf', 2, 'leaves'],
    ['bay leaf', 2, 'bay leaves'], ['bay leaves', 2, 'bay leaves'], ['chickpeas', 2, 'chickpeas'], ['loaf', 2, 'loaves'],
    ['knife', 2, 'knives'], ['wolf', 2, 'wolves'], ['sweet potato', 2, 'sweet potatoes'], ['mango', 2, 'mangoes'],
    ['avocado', 2, 'avocadoes'], ['radish', 2, 'radishes'], ['peach', 2, 'peaches'], ['box', 2, 'boxes'], ['glass', 2, 'glasses'],
    ['strawberry', 2, 'strawberries'], ['turkey', 2, 'turkeys'], ['bell pepper', 2, 'bell peppers'], ['egg', 1.5, 'eggs'],
  ]) assert.equal(pluralizeName(name, quantity), shown, `${name} ${quantity}`);
});

test('one or less, no quantity and uncountable names are left as they are', () => {
  for (const [name, quantity] of [
    ['egg', 1], ['egg', 0.5], ['egg', null], ['', 2],
    ...['rice', 'brown flour', 'salt', 'sugar', 'water', 'oat milk', 'butter', 'olive oil', 'garlic', 'sour cream', 'juice', 'zest'].map(name => [name, 2]),
  ]) assert.equal(pluralizeName(name, quantity), name, `${name} ${quantity}`);
});

const ingredient = (id: string, quantity: number, unit: string | null, name: string) => ({ id, line: Number(id), quantity, unit, name, notes: null });

test('the recipe screen and cook mode agree the name with the number shown, and the reading is left alone', () => {
  const reading = {
    version: 1 as const,
    ingredients: [ingredient('0', 2, null, 'egg'), ingredient('1', 1, null, 'banana'), ingredient('2', 3, null, 'carrot'), ingredient('3', 2, 'cup', 'oat')],
    steps: [
      { line: 0, uses: [{ ingredientId: '0', share: 0.5 }, { ingredientId: '2', share: 0.5 }, { ingredientId: '0', share: null }] },
      { line: 1, uses: [{ ingredientId: '2', share: 0.3333 }, { ingredientId: '3', share: 1 }] },
    ],
  };
  const kept = structuredClone(reading);
  const { ingredients, steps } = readingAmounts(reading);
  const rows = (list: { amount?: string; name: string }[]) => list.map(row => [row.amount, row.name]);
  assert.deepEqual(rows(ingredients), [['2', 'eggs'], ['1', 'banana'], ['3', 'carrots'], ['2 cups', 'oat']]);
  assert.deepEqual(rows(steps.get('written-0')!), [['1', 'egg'], ['1½', 'carrots'], ['', 'egg']]);
  assert.deepEqual(rows(steps.get('written-1')!), [['1', 'carrot'], ['2 cups', 'oat']]);
  assert.deepEqual(reading, kept);
});

test('only the last word of a name takes its ending', () => {
  assert.equal(pluralizeName('potato bun', 2), 'potato buns');
  assert.equal(pluralizeName('leaf lettuce', 2), 'leaf lettuces');
});
