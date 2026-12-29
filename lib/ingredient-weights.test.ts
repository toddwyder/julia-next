import assert from 'node:assert/strict';
import test from 'node:test';

import { gramsPerCup } from './ingredient-weights.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import { scaleLine } from './scale.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';

const estimate = (line: string, factor = 1) => scaleLine(line, factor, 'metric', true);
const table = (rows: [string, string][], factor = 1) => {
  for (const [line, shown] of rows) assert.equal(estimate(line, factor), shown, `${line} x ${factor}`);
};

test('cups and spoons of a sure ingredient are said as estimated grams', () => {
  table([
    ['1 cup flour', 'about 125 g flour'],
    ['1 C. flour', 'about 125 g flour'],
    ['1 1/2 cups all-purpose flour', 'about 190 g all-purpose flour'],
    ['⅓ cup sugar', 'about 65 g sugar'],
    ['1 cup packed light brown sugar', 'about 220 g packed light brown sugar'],
    ['1 cup unsalted butter, softened', 'about 225 g unsalted butter, softened'],
    ['1 tablespoon honey', 'about 21 g honey'],
    ['1 cup milk', 'about 245 g milk'],
    ['1 cup white rice', 'about 185 g white rice'],
    ['1 cup rolled oats', 'about 80 g rolled oats'],
    ['1 cup of sugar', 'about 200 g of sugar'],
    ['1 cup melted unsalted butter', 'about 225 g melted unsalted butter'],
    ['1 cup chocolate chips, melted', 'about 170 g chocolate chips, melted'],
    ['1 cup (2 sticks) unsalted butter', 'about 225 g (2 sticks) unsalted butter'],
    ['1 cup all-purpose flour (spooned and leveled)', 'about 125 g all-purpose flour (spooned and leveled)'],
    ['- 1 cup flour, plus more for dusting', '- about 125 g flour, plus more for dusting'],
  ]);
});

test('ranges, mixed amounts and scaled servings are estimated from the exact amount', () => {
  table([
    ['1-2 cups flour', 'about 125–250 g flour'],
    ['1 cup to 2 cups flour', 'about 125–250 g flour'],
    ['1 cup plus 2 tbsp flour', 'about 140 g flour'],
  ]);
  table([
    ['1 cup flour', 'about 250 g flour'],
    ['⅓ cup sugar', 'about 135 g sugar'],
    ['1-2 cups flour', 'about 250–500 g flour'],
  ], 2);
  table([['1 cup flour', 'about 65 g flour']], 0.5);
});

test("the recipe's own weight always wins", () => {
  table([
    ['1 cup (130 g) flour', '130 g flour'],
    ['1 cup flour (4 1/4 oz)', '120 g flour'],
    ['1 cup / 130g flour', '130 g flour'],
    ['1 cup flour, about 130 g', '237 ml flour, about 130 g'],
    ['1 cup flour or 130 g', '237 ml flour or 130 g'],
    ['1 cup (240 ml / 8 oz) milk', '240 ml milk'],
    ['1 cup butter (2 sticks / 8 oz)', '227 g butter'],
  ]);
});

test('unsure means no guess: millilitres as before', () => {
  const unsure = [
    '1 cup oil', '1 tsp salt', '1 cup rice', '1 cup oats', '1 cup yogurt', '1 cup cream', '1 cup chocolate',
    '1 cup almond flour', '1 cup self-raising flour', '1 cup flour (almond)', '1 cup flour (gluten-free)', '1 cup coconut milk',
    '1 cup condensed milk', '1 cup butter beans', '1 cup peanut butter chips', '1 cup flour mixture', '1 cup sugar snap peas',
    '1 cup sifted flour', '1 cup flour, sifted', '1 cup cooked white rice', '1 cup white rice, cooked', '1 cup milk or water',
    '1 cup sugar, preferably brown', '1 cup lightly packed brown sugar', '1 cup hot cocoa', '1 cup water chestnuts',
    '1 cup melted chocolate chips', '1 cup melted shredded cheddar', '1 cup sugar and spice', '1 cup flour and sugar', '8 fl oz milk', '1 pint milk',
  ];
  for (const line of unsure) assert.equal(estimate(line), scaleLine(line, 1, 'metric'), line);
  for (const name of ['', 'oil', 'salt', 'constructor', 'for dusting']) assert.equal(gramsPerCup(name), null, name);
});

test('imperial and as written are unchanged', () => {
  for (const line of ['1 cup flour', '250 ml milk', '1 cup (130 g) flour', '1-2 cups sugar']) {
    for (const factor of [1, 2]) {
      for (const system of ['imperial', 'written'] as const) assert.equal(scaleLine(line, factor, system, true), scaleLine(line, factor, system), line);
    }
  }
});

const ingredients = '1 cup flour\n1-2 cups sugar\n1 cup oil\n1 cup (130 g) flour';
const reading = {
  version: 1 as const,
  ingredients: [
    { id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: null },
    { id: 'i2', line: 1, quantity: 1, unit: 'cup', name: 'sugar', notes: '1–2 cups' },
    // A reading that names what the line does not: the line's words decide.
    { id: 'i3', line: 2, quantity: 1, unit: 'cup', name: 'olive oil', notes: null },
    { id: 'i4', line: 3, quantity: 1, unit: 'cup', name: 'flour', notes: '130 g' },
  ],
  steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 0.5 }, { ingredientId: 'i3', share: 1 }] }],
};

test('a read recipe and its cook mode say the same estimates, by the share a step uses', () => {
  const shown = scaledReading(reading, 2, 'metric', ingredients);
  assert.deepEqual(shown.ingredients.map(row => row.amount), ['about 250 g', 'about 400–800 g', '473 ml', '260 g']);
  assert.deepEqual(shown.steps.get('written-0')!.map(row => row.amount), ['about 125 g', '473 ml']);
  const instruction = 'Whisk the flour with the olive oil.';
  const { pieces } = scaledCookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, 2, 'metric');
  assert.deepEqual(pieces.flatMap(piece => piece.amount ?? []), ['about 125 g', '473 ml']);
});

test('a reading whose amount is not the line\'s gets no estimate', () => {
  const misread = { ...reading, ingredients: reading.ingredients.map(one => one.id === 'i1' ? { ...one, quantity: 3 } : one) };
  assert.equal(scaledReading(misread, 1, 'metric', ingredients).ingredients[0].amount, '710 ml');
});

test('the shopping list is not given estimates', () => {
  const recipe = { id: 'r', title: 'r', content: { kind: 'written' as const, ingredients, reading } };
  assert.equal(JSON.stringify(itemsFromRecipe(recipe, 1, 'metric')).includes('about'), false);
});

// The three wrong numbers found in review of the estimates.
const bothScreens = (line: string, name: string, notes: string | null, quantity = 1) => {
  const reading = { version: 1 as const, ingredients: [{ id: 'i', line: 0, quantity, unit: 'cup', name, notes }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] };
  const instruction = `Add the ${name}.`;
  const [row] = scaledReading(reading, 2, 'metric', line).ingredients;
  const { pieces } = scaledCookStep({ ingredients: line, steps: instruction, reading }, { id: 'written-0', instruction }, 2, 'metric');
  return [row.amount, row.notes, pieces.flatMap(piece => piece.amount ?? []).join()];
};

test("a weight in brackets is said and scaled, never a volume beside it", () => {
  table([
    ['1 cup flour (240 ml / 120 g)', '240 g flour'],
    ['1 cup flour [120 g]', '240 g flour'],
    ['1 cup (240 ml) flour (120 g)', '240 g flour'],
  ], 2);
  for (const notes of [null, '240 ml / 120 g']) assert.deepEqual(bothScreens('1 cup flour (240 ml / 120 g)', 'flour', notes), ['240 g', null, '240 g']);
  for (const notes of [null, '120 g']) assert.deepEqual(bothScreens('1 cup flour [120 g]', 'flour', notes), ['240 g', null, '240 g']);
  assert.equal(scaleLine('1 cup flour [120 g]', 2, 'imperial', true), '2 cups flour [120 g]');
});

test('packed is only weighed where the table weighed it packed', () => {
  table([
    ['1 cup packed powdered sugar', '237 ml packed powdered sugar'],
    ['1 cup powdered sugar, firmly packed', '237 ml powdered sugar, firmly packed'],
    ['1 cup packed brown sugar', 'about 220 g packed brown sugar'],
  ]);
});

test('"or" stays between two amounts, and no range runs backwards', () => {
  table([['1/4 cup or 2 tbsp honey', 'about 85 g or about 42 g honey']]);
  table([['1/4 cup or 2 tbsp honey', 'about 170 g or about 85 g honey']], 2);
  table([['1/4 cup to 2 tbsp honey', 'about 42–85 g honey']]);
  assert.deepEqual(bothScreens('1/4 cup or 2 tbsp honey', 'honey', 'or 2 tbsp', 0.25),
    ['about 170 g or about 85 g', null, 'about 170 g or about 85 g']);
});

test('"oz" beside millilitres is fluid ounces, not a weight', () => {
  table([
    ['1 cup milk (240 ml / 8 oz)', '240 ml milk'],
    ['1 cup butter (2 sticks / 8 oz)', '227 g butter'],
    ['1 cup milk (240 ml / 8 oz / 245 g)', '245 g milk'],
  ]);
  table([['1 cup milk (240 ml / 8 oz)', '480 ml milk']], 2);
  for (const notes of [null, '240 ml / 8 oz', '240 ml, 8 oz']) {
    assert.equal(bothScreens('1 cup milk (240 ml / 8 oz)', 'milk', notes).join(' ').includes(' g'), false, String(notes));
  }
});
