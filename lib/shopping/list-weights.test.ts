// JUL-506: a weight the recipe gives always wins, on the Add-to-list checklist and the shopping
// list too. The lines are from the card's public recipe, the cream and flour among them.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from '../recipe-reading/shape.js';
import { scaledReading } from '../scaled-recipe.ts';
import type { System } from '../units.ts';
import { itemsFromRecipe } from './from-recipe.ts';
import { combine, newItem, type ShoppingItem } from './list.ts';

type Row = [line: string, quantity: number, unit: string | null, name: string, notes: string | null];

const COOKIES: Row[] = [
  ['3/4 cup (12 Tbsp; 170g) unsalted butter, softened to room temperature', 0.75, 'cup', 'unsalted butter', '12 Tbsp; 170g, softened to room temperature'],
  ['3/4 cup (150g) granulated sugar', 0.75, 'cup', 'granulated sugar', '150g'],
  ['2 cups + 2 Tablespoons (266g) all-purpose flour (spooned & leveled)', 2.125, 'cup', 'all-purpose flour', '266g, spooned & leveled'],
  ['2 teaspoons pure vanilla extract', 2, 'teaspoon', 'vanilla', null],
  ['1 cup (200g) granulated sugar', 1, 'cup', 'granulated sugar', '200g'],
  ['6 Tablespoons (85g) unsalted butter, at room temperature and cut into 6 pieces', 6, 'tablespoon', 'unsalted butter', '85g, at room temperature and cut into 6 pieces'],
  ['1/3 cup (80g/ml) heavy cream, at room temperature', 0.333, 'cup', 'heavy cream', '80g/ml, at room temperature'],
];

const reading = (rows: Row[]): Reading => ({
  version: 1, steps: [],
  ingredients: rows.map(([, quantity, unit, name, notes], line) => ({ id: `i${line}`, line, quantity, unit, name, notes })),
});
const text = (rows: Row[]) => rows.map(row => row[0]).join('\n');

let added = 0;
/** What one add of these rows puts on the list. */
const add = (rows: Row[], factor = 1, system: System = 'metric'): ShoppingItem[] =>
  itemsFromRecipe({ id: 'r', title: 'Cookies', content: { kind: 'written', ingredients: text(rows), reading: reading(rows) } }, factor, system)
    .map(item => ({ ...item, id: `x${String(added++).padStart(4, '0')}`, done: false, createdAt: '2026-12-31' }));
const listed = (items: ShoppingItem[]) => combine(items).map(line => `${line.name}: ${line.amount}`);

test('a weight the recipe gives is what the list says, at the chosen servings, joined rows in grams', () => {
  const rest = (amounts: string[]) => ['unsalted butter', 'granulated sugar', 'all-purpose flour', 'vanilla', 'heavy cream'].map((name, i) => `${name}: ${amounts[i]}`);
  assert.deepEqual(listed(add(COOKIES)), rest(['255 g', '350 g', '266 g', '10 ml', '80 g']));
  assert.deepEqual(listed(add(COOKIES, 0.5)), rest(['128 g', '175 g', '133 g', '5 ml', '40 g']));
  assert.deepEqual(listed(add(COOKIES, 2)), rest(['510 g', '700 g', '532 g', '20 ml', '160 g']));
});

test('one row without a weight keeps the total in millilitres, and one row for the food', () => {
  const plain: Row[] = [['1 cup granulated sugar', 1, 'cup', 'granulated sugar', null]];
  assert.deepEqual(listed([...add([COOKIES[1]]), ...add(plain)]), ['granulated sugar: 414 ml']);
});

test('items saved before still join: an old one in ml says ml, an old one with its weight in grams', () => {
  const old = (amount: string, quantity: number): ShoppingItem =>
    ({ id: `o${amount}`, name: 'all-purpose flour', aisle: 'pantry', done: false, createdAt: '2026-12-30', recipeId: 'r0', recipe: 'Old', amount, quantity, unit: 'ml' });
  assert.deepEqual(listed([old('266 g', 502.75), ...add([COOKIES[2]])]), ['all-purpose flour: 532 g']);
  assert.deepEqual(listed([old('473 ml', 473.18), ...add([COOKIES[2]])]), ['all-purpose flour: 976 ml']);
  assert.deepEqual(listed([old('1,134 g', 1000), old('1.5 kg', 1000)]), ['all-purpose flour: 2,634 g']);
  assert.deepEqual(listed([newItem('t', 'all-purpose flour')!, ...add([COOKIES[2]])]), ['all-purpose flour: 266 g', 'all-purpose flour: ']);
});

test('no estimate reaches the list, and Written and Imperial lists are as they were', () => {
  assert.deepEqual(listed(add([COOKIES[3]])), ['vanilla: 10 ml']);
  assert.deepEqual(listed(add([COOKIES[0], COOKIES[5]], 1, 'written')), ['unsalted butter: 1 cup + 2 tablespoons']);
  assert.deepEqual(listed(add([COOKIES[0], COOKIES[5]], 1, 'imperial')), ['unsalted butter: 1 cup + 2 tablespoons']);
});

test('a note does not say the amount beside it a second time', () => {
  const [butter] = scaledReading(reading([COOKIES[0]]), 0.5, 'written', COOKIES[0][0]).ingredients;
  assert.deepEqual([butter.amount, butter.notes], ['¼ cup + 2 tablespoons', '85g, softened to room temperature']);
  const [own] = scaledReading(reading([COOKIES[0]]), 1, 'written', COOKIES[0][0]).ingredients;
  assert.equal(own.notes, '12 Tbsp; 170g, softened to room temperature');
});

test('in Imperial a weight written as grams or millilitres is said in ounces alone', () => {
  const cream = (factor: number) => scaledReading(reading([COOKIES[6]]), factor, 'imperial', COOKIES[6][0]).ingredients[0].notes;
  assert.equal(cream(0.5), '1½ oz, at room temperature');
  assert.equal(cream(1), '80g/ml, at room temperature');
  assert.equal(cream(2), '5½ oz, at room temperature');
});
