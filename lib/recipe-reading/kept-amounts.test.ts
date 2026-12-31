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
  assert.deepEqual(notesAfter('rice and (300g) peas', [null, null, 'rice', null], [null, null, 'pea', null]), [null, '300g']);
});

const doubled = (line: string, read: Read) => {
  const [row] = scaledReading(keptWeights(reading(read), line).reading, 2, 'written', line).ingredients;
  return `${row.amount} ${row.name}, ${row.notes}`;
};

test('a weight put back follows the servings, and the size of each does not', () => {
  assert.equal(doubled('1 cup (200g) caster sugar', [1, 'cup', 'caster sugar', null]), '2 cups caster sugar, 400g');
  assert.equal(doubled('2 trout fillets (6 oz each)', [2, null, 'trout fillet', null]), '4 trout fillets, 6 oz each');
});

// A weight written out in the singular after a count above one is shown as the size of each.
test('an unmarked size written out in the singular is put back, and stays the size of each when doubled', () => {
  assert.equal(doubled('1 (3 pound) chicken', [1, null, 'chicken', null]), '2 chickens, 3 pound');
  assert.deepEqual(notesAfter('2 (3 pound) chickens', [2, null, 'chicken', null]), ['3 pound']);
  assert.equal(doubled('2 (3 pound) chickens', [2, null, 'chicken', null]), '4 chickens, 3 pound');
});

test('an unmarked size of each of several things is left out, where doubling would make it a wrong total', () => {
  const before = reading([2, null, 'butter', null]);
  assert.deepEqual(keptWeights(before, '2 x 200g butter'), { reading: before, weightsPutBack: 0 });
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
    [[1, 'can', 'bean', null], '400g tin', '2 cans beans, 400g tin'],
    [[1, null, 'bean', 'tin'], '400g tin', '2 tins beans, 400g'],
  ] as [Read, string, string][]) {
    assert.deepEqual(notesAfter('1 (400g) tin beans', read), [note]);
    assert.equal(doubled('1 (400g) tin beans', read), twice);
  }
  for (const line of ['2 x 200g packs butter', '2 (200g) packs butter']) {
    assert.equal(doubled(line, [2, 'package', 'butter', null]), '4 packages butter, 200g packs');
  }
});

test('a lost size of one pack, read with no unit, goes back and is not doubled', () => {
  for (const line of ['2 x 200g packs butter', '2 (200g) packs butter']) {
    assert.equal(doubled(line, [2, null, 'butter', 'packs']), '4 packs butter, 200g', line);
  }
});

// The review of #894: a wrong weight is worse than a missing one.
test('the weight of a pan, a dish, a tin to bake in or a bag to roast in is never put back', () => {
  for (const line of ['1 loaf brioche, baked in a 2kg pan', '2 cups rye flour, for a 2-lb loaf pan', '1 goose, in a 10-pound goose bag',
    '1 cup rice, in a 1 kg baking dish', '1 cup rice, pressed into a 900g tin', '1 cup rice for a 900g loaf tin', '1 cup rice, in a loaf pan (about 2 lb)', '1 turkey (5 kg roasting bag)']) {
    const before = reading([1, null, 'rice', null]);
    assert.deepEqual(keptWeights(before, line), { reading: before, weightsPutBack: 0 }, line);
  }
  assert.deepEqual(notesAfter('1 cup (200g) sugar, baked in a 2kg pan', [1, 'cup', 'sugar', 'baked in a pan']), ['200g, baked in a pan']);
});

test('a tin, bag or pot the food comes in is still its size', () => {
  assert.deepEqual(notesAfter('2 (400g) tins tomatoes', [2, 'can', 'tomato', null]), ['400g tins']);
  assert.deepEqual(notesAfter('1 (5-pound) bag flour', [1, null, 'flour', 'bag']), ['5-pound, bag']);
  assert.deepEqual(notesAfter('1 (500g) pot yogurt', [1, null, 'yogurt', null]), ['500g']);
});

test('a range with its unit at both ends is one weight, said once', () => {
  for (const range of ['120g-140g', '120g–140g', '120g to 140g']) {
    assert.deepEqual(notesAfter(`1 cup (${range}) spelt flour`, [1, 'cup', 'spelt flour', null]), [range], range);
  }
});

test('a count, a dash and a size is not a range', () => {
  assert.deepEqual(notesAfter('1 - 15 ounce can chickpeas', [1, 'can', 'chickpea', null]), ['15 ounce can']);
});

test('a food whose name the line writes otherwise still gets its own weight, or none', () => {
  const two = (name: string) => [[1, 'cup', 'sugar', null], [1, 'cup', name, null]] as Read[];
  assert.deepEqual(notesAfter('1 cup (150g) sugar and 1 cup (120g) berries', ...two('berry')), ['150g', '120g']);
  assert.deepEqual(notesAfter('1 cup (150g) sugar and 1 cup (120g) garbanzos', ...two('chickpea')), [null, null]);
});

test('a second amount of the same food takes its own weight beside it', () => {
  const line = '1 cup (200g) sugar, plus 1 cup (200g) for topping';
  assert.deepEqual(notesAfter(line, [1, 'cup', 'sugar', 'plus 1 cup for topping']), ['200g, plus 1 cup (200g) for topping']);
  assert.deepEqual(notesAfter(line, [1, 'cup', 'sugar', 'plus 1 cup (200g) for topping']), ['plus 1 cup (200g) for topping']);
});

test('a weight read for one food does not stand for the same weight of another', () => {
  const line = '100g butter and 100g dark chocolate';
  assert.deepEqual(notesAfter(line, [100, 'g', 'butter', null], [null, null, 'dark chocolate', null]), [null, '100g']);
  assert.deepEqual(notesAfter(line, [null, null, 'butter', null], [100, 'g', 'dark chocolate', null]), ['100g', null]);
  assert.deepEqual(notesAfter(line, [100, 'g', 'butter', null], [100, 'g', 'dark chocolate', null]), [null, null]);
});

test('a weight written in words is put back in those words', () => {
  assert.deepEqual(notesAfter('1 cup (half a pound) butter', [1, 'cup', 'butter', null]), ['half a pound']);
  assert.deepEqual(notesAfter('one pound ground beef', [null, null, 'ground beef', null]), ['one pound']);
  assert.deepEqual(notesAfter('1 bag (half-kilo) flour', [1, null, 'flour', 'bag']), ['half-kilo, bag']);
  assert.deepEqual(notesAfter('one pound ground beef', [1, 'pound', 'ground beef', null]), [null]);
});

test('a small weight said rounded in another measure is not said twice', () => {
  assert.deepEqual(notesAfter('1 oz pecorino', [30, 'g', 'pecorino', null]), [null]);
});

test('a weight beside a word that only looks like a vessel or a weight is judged rightly', () => {
  assert.deepEqual(notesAfter('2 tablespoons (30g) for the pan', [2, 'tablespoon', 'butter', null]), ['30g']);
  assert.deepEqual(notesAfter('1 cup (100g) pan-fried shallots', [1, 'cup', 'shallot', null]), ['100g']);
  for (const line of ['1 slice of a pound cake', '1 pound cake']) {
    assert.deepEqual(notesAfter(line, [1, null, 'cake', null]), [null], line);
  }
});

// The re-check of #894: with two foods on a line, any doubt about whose weight it is leaves it out.
test('two foods of which one is named inside the other get no weight', () => {
  for (const [line, first, second] of [
    ['1 cup brown sugar (200g) and 1/2 cup sugar (100g)', 'brown sugar', 'sugar'],
    ['1 cup olive oil (200g) and 1 tablespoon oil (15g)', 'olive oil', 'oil'],
    ['1 cup buttermilk (240g) and 1/2 cup milk (120g)', 'buttermilk', 'milk'],
    ['1 cup rye flour (120g) and 1/2 cup rye flour (60g)', 'rye flour', 'rye flour'],
  ]) {
    assert.deepEqual(notesAfter(line, [1, 'cup', first, null], [0.5, 'cup', second, null]), [null, null], line);
  }
});

test('a food named twice on a line, or only inside a longer word, gets no weight, nor does the other', () => {
  const two = (first: string, second: string) => [[1, 'cup', first, null], [1, 'cup', second, null]] as Read[];
  assert.deepEqual(notesAfter('1 cup oats (90g), 1 cup dates and more oats', ...two('oat', 'date')), [null, null]);
  assert.deepEqual(notesAfter('1 cup buttermilk (240g) and 1 cup dates', ...two('milk', 'date')), [null, null]);
});

test('a weight after a long name stays with it, and one halfway between two foods is left out', () => {
  const two = (first: string, second: string) => [[1, 'cup', first, null], [1, null, second, null]] as Read[];
  assert.deepEqual(notesAfter('1 cup unsweetened desiccated coconut (60g) and 1 egg', ...two('unsweetened desiccated coconut', 'egg')), ['60g', null]);
  assert.deepEqual(notesAfter('dates (90g) oats', ...two('date', 'oat')), [null, null]);
});
