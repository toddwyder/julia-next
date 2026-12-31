import test from 'node:test';
import assert from 'node:assert/strict';

import { scaledReading } from '../scaled-recipe.ts';
import { keptWeights } from './kept-amounts.ts';
import type { Reading } from './shape.js';

type Read = [quantity: number | null, unit: string | null, name: string, notes: string | null, line?: number];
const reading = (...all: Read[]): Reading => ({
  version: 1,
  ingredients: all.map(([quantity, unit, name, notes, line = 0], index) => ({ id: `i${index}`, line, quantity, unit, name, notes })),
  steps: [],
});
const notesAfter = (line: string, ...all: Read[]) => keptWeights(reading(...all), line).reading.ingredients.map(one => one.notes);

test('a weight the reading dropped goes back at the front of the note, in the recipe’s own words', () => {
  const cases: [line: string, read: Read, note: string][] = [
    ['1 cup (200g) caster sugar', [1, 'cup', 'caster sugar', null], '200g'],
    ['2/3 cup (90g) rye flour, sifted', [0.667, 'cup', 'rye flour', 'sifted'], '90g, sifted'],
    ['1/2 cup (120g/ml) plain yogurt', [0.5, 'cup', 'plain yogurt', null], '120g/ml'],
    ['3/4 cup (12 Tbsp; 170g) ghee', [0.75, 'cup', 'ghee', null], '12 Tbsp; 170g'],
    ['3/4 cup (12 Tbsp; 170g) ghee', [0.75, 'cup', 'ghee', '12 Tbsp'], '170g, 12 Tbsp'],
    ['1 cup/110 grams muscovado', [1, 'cup', 'muscovado sugar', null], '110 grams'],
    ['2 trout fillets (about 6 oz each)', [2, null, 'trout fillet', null], 'about 6 oz each'],
    ['1 (14-ounce) block tofu', [1, null, 'tofu', 'block'], '14-ounce, block'],
    ['1 (3 pound) chicken', [1, null, 'chicken', null], '3 pound'],
    ['2 cups pears (from 400-450 g whole fruit)', [2, 'cup', 'pear', null], '400-450 g'],
    ['200 g butter plus 50 g for the tin', [200, 'g', 'butter', 'for the tin'], 'plus 50 g, for the tin'],
  ];
  for (const [line, read, note] of cases) assert.deepEqual(notesAfter(line, read), [note], line);
});

test('a line that lost no weight is left exactly as read', () => {
  const cases: [line: string, ...Read[]][] = [
    ['200 g sugar', [200, 'g', 'sugar', null]],
    ['400-450 g plums', [400, 'g', 'plum', 'or up to 450']],
    ['8 oz feta', [0.5, 'pound', 'feta', null]],
    ['8 oz feta', [8, 'ounce', 'feta', null]],
    ['1 block (8 oz) feta', [1, null, 'feta', 'half a pound']],
    ['1 block (450g) feta', [1, null, 'feta', 'about 1 lb']],
    ['1 lb/500g mince', [1, 'pound', 'mince', null]],
    ['2 lb 2 oz squash', [2.125, 'pound', 'squash', null]],
    ['1 cup (200g) caster sugar', [1, 'cup', 'caster sugar', '200 grams']],
    ['2 x 400g tins chickpeas', [2, 'can', 'chickpea', '400 g each']],
    ['bake at 350°F in a 9-inch tin, about 2 quarts', [null, null, 'tin', null]],
    ['For the 200g dough:', [null, null, 'For the 200g dough', 'heading']],
  ];
  for (const [line, ...all] of cases) {
    const before = reading(...all);
    const { reading: after, weightsPutBack } = keptWeights(before, line);
    assert.deepEqual([after, weightsPutBack], [before, 0], line);
  }
});

test('a line read as two ingredients gives its lost weight to one of them, the nearer by name', () => {
  const lines = '1 egg\n1 cup flour (125g) and 1 tablespoon sugar';
  const { reading: after, weightsPutBack } = keptWeights(reading([1, null, 'egg', null], [1, 'cup', 'flour', null, 1], [1, 'tablespoon', 'sugar', null, 1]), lines);
  assert.deepEqual(after.ingredients.map(one => one.notes), [null, '125g', null]);
  assert.equal(weightsPutBack, 1);
  assert.deepEqual(notesAfter('rice and peas (300g peas)', [null, null, 'rice', null], [null, null, 'pea', null]), [null, '300g']);
});

const doubled = (line: string, read: Read) => {
  const [row] = scaledReading(keptWeights(reading(read), line).reading, 2, 'written', line).ingredients;
  return `${row.amount} ${row.name}, ${row.notes}`;
};

test('a weight put back follows the servings, and the size of each does not', () => {
  assert.equal(doubled('1 cup (200g) caster sugar', [1, 'cup', 'caster sugar', null]), '2 cups caster sugar, 400g');
  assert.equal(doubled('2 trout fillets (6 oz each)', [2, null, 'trout fillet', null]), '4 trout fillets, 6 oz each');
});

test('an unmarked size of a single thing is put back, and doubled is the right total, as for a complete reading', () => {
  assert.equal(doubled('1 (3 pound) chicken', [1, null, 'chicken', null]), '2 chickens, 6 pounds');
});

test('an unmarked size of each of several things is left out, where doubling would make it a wrong total', () => {
  for (const line of ['2 (3 pound) chickens', '2 x 200g butter']) {
    const before = reading([2, null, line.includes('butter') ? 'butter' : 'chicken', null]);
    assert.deepEqual(keptWeights(before, line), { reading: before, weightsPutBack: 0 }, line);
  }
});

test('another food’s weight goes back beside that food in the note, or not at all', () => {
  const line = 'egg wash: 1 egg beaten with 1 tablespoon (15g/ml) milk';
  assert.deepEqual(notesAfter(line, [1, null, 'egg', 'beaten with 1 tablespoon milk, for egg wash']), ['beaten with 1 tablespoon (15g/ml) milk, for egg wash']);
  assert.equal(doubled(line, [1, null, 'egg', 'beaten with 1 tablespoon milk']), '2 eggs, beaten with 2 tablespoons (30g/ml) milk');
  assert.deepEqual(notesAfter(line, [1, null, 'egg', 'beaten with milk']), ['beaten with milk']);
  assert.deepEqual(notesAfter('2 cups flour and 1 tablespoon (15g) sugar', [2, 'cup', 'flour', null], [1, 'tablespoon', 'sugar', null]), [null, '15g']);
});

test('a temperature is not a weight', () => {
  for (const line of ['1 cup water (105°F to 115°F)', '1 cup water, heated to 40C', '2 cups milk (about 43 degrees C)']) {
    const before = reading([Number(line[0]), 'cup', 'water', null]);
    assert.deepEqual(keptWeights(before, line), { reading: before, weightsPutBack: 0 }, line);
  }
});

// The weight of one tin or pack is not the amount said another way.
test('a lost size of one tin reads as the size of one, at the recipe’s own servings and doubled', () => {
  for (const [read, note, twice] of [
    [[1, 'can', 'bean', null], '400g tin', '2 cans bean, 400g tin'],
    [[1, null, 'bean', 'tin'], '400g tin', '2 beans, 400g tin'],
  ] as [Read, string, string][]) {
    assert.deepEqual(notesAfter('1 (400g) tin beans', read), [note]);
    assert.equal(doubled('1 (400g) tin beans', read), twice);
  }
  for (const line of ['2 x 200g packs butter', '2 (200g) packs butter']) {
    assert.equal(doubled(line, [2, 'package', 'butter', null]), '4 packages butter, 200g packs');
  }
});

// Waits for "pack" to be a package word to the servings (JUL-523); make it a real test after the rebase.
test('a lost size of one pack, read with no unit, goes back and is not doubled', { todo: 'waits for JUL-523' }, () => {
  for (const line of ['2 x 200g packs butter', '2 (200g) packs butter']) {
    assert.equal(doubled(line, [2, null, 'butter', 'packs']), '4 butter, 200g packs', line);
  }
});
