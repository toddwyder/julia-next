import assert from 'node:assert/strict';
import test from 'node:test';

import { demoRecipes } from './recipe-demo-data.js';
import { noteRange, restated, scaleLine } from './scale.ts';
import { scaledLinked, scaledReading } from './scaled-recipe.ts';
import { readSystem, saveSystem, temperatureNote, unitOf } from './units.ts';

const metric = (line: string, factor = 1) => scaleLine(line, factor, 'metric');
const imperial = (line: string, factor = 1) => scaleLine(line, factor, 'imperial');

test('the spellings of a unit', () => {
  for (const word of ['cup', 'Cups', 'Tbsp.', 'fl. oz', 'fluid ounces', 'kg', 'litres', 'LB']) assert.ok(unitOf(word), word);
  for (const word of ['clove', 'can', 'stick', 'pinch', '', null, 'constructor']) assert.equal(unitOf(word), null, String(word));
});

test('metric says ranges, mixed amounts and two amounts on a line', () => {
  assert.equal(metric('1-2 cups water'), '237-473 ml water');
  assert.equal(metric('1 cup plus 2 tbsp milk'), '266 ml milk');
  assert.equal(metric('4 cups flour, plus 2 tbsp for dusting'), '946 ml flour, plus 30 ml for dusting');
  assert.equal(metric('1.5 kg potatoes'), '1,500 g potatoes');
  assert.equal(metric('1 gallon water'), '3,785 ml water');
});

test('the recipe\'s own figure wins over a converted one, and the other is not repeated', () => {
  assert.equal(metric('8 oz (225 g) butter'), '225 g butter');
  assert.equal(metric('1 cup / 120 g flour', 2), '240 g flour');
  assert.equal(metric('1 cup (about 8 oz) cheese'), '227 g cheese');
  assert.equal(imperial('200g (7 oz) sugar'), '7 oz sugar');
  assert.equal(imperial('1 cup (240 ml) milk'), '1 cup milk');
  assert.equal(metric('1 cup (2 sticks) butter'), '237 ml (2 sticks) butter');
});

test('a package keeps its count; its size converts and is never multiplied', () => {
  assert.equal(metric('1 (14 oz) can tomatoes', 2), '2 (397 g) cans tomatoes');
  assert.equal(metric('1 can (14.5 oz) tomatoes', 2), '2 cans (411 g) tomatoes');
  assert.equal(metric('2 14-ounce cans beans'), '2 397-g cans beans');
  assert.equal(metric('2 salmon fillets (6 oz each)'), '2 salmon fillets (170 g each)');
});

test('imperial converts metric lines with the kitchen measures scaling uses', () => {
  assert.equal(imperial('500 g flour'), '1 lb 1½ oz flour');
  assert.equal(imperial('250ml cream'), '1 cup + 1 Tbsp cream');
  assert.equal(imperial('1 l milk', 2), '8⅓ cups + 2 Tbsp milk');
  // Too little for ounces and halves to say.
  assert.equal(imperial('5 g yeast'), '5 g yeast');
});

test('what does not convert keeps the recipe\'s own words', () => {
  for (const line of ['0.33 onion', '2 large eggs', '1 8-inch pie crust', 'salt to taste', 'Juice of 1 lemon']) {
    assert.equal(metric(line), line);
    assert.equal(imperial(line), line);
  }
  assert.equal(imperial('1 cup flour'), '1 cup flour');
  assert.equal(imperial('16 ounces pasta'), '16 ounces pasta');
});

test('a temperature is only said where the other scale is missing', () => {
  assert.equal(temperatureNote('Bake at 425 degrees.', 'metric'), '425 degrees is 220°C.');
  assert.equal(temperatureNote('Bake at 350-375 F.', 'metric'), '350-375 F is 175–190°C.');
  assert.equal(temperatureNote('Heat to 200°C (400°F).', 'metric'), null);
  assert.equal(temperatureNote('Add 1 C sugar and turn 90 degrees.', 'metric'), null);
  assert.equal(temperatureNote('Preheat to 180C.', 'imperial'), '180C is 355°F.');
  assert.equal(temperatureNote('Heat to 350°F.', 'written'), null);
});

const reading = {
  version: 1 as const,
  ingredients: [
    { id: 'a', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: '120 g, sifted' },
    { id: 'b', line: 1, quantity: 1, unit: 'can', name: 'tomato', notes: '14 oz' },
    { id: 'c', line: 2, quantity: 3, unit: 'slice', name: 'bacon', notes: null },
    { id: 'd', line: 3, quantity: 1, unit: 'cup', name: 'water', notes: null },
  ],
  steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 0.5 }] }],
};

test('a read recipe converts from its own numbers, preferring a weight its note gives', () => {
  const { ingredients, steps } = scaledReading(reading, 1, 'metric');
  assert.deepEqual(ingredients.map(row => [row.amount, row.notes]), [['120 g', 'sifted'], ['1 can', '397 g'], ['3 slices', null], ['237 ml', null]]);
  assert.equal(steps.get('written-0')![0].amount, '60 g');
  assert.deepEqual(scaledReading(reading, 2, 'metric').ingredients.map(row => row.amount), ['240 g', '2 cans', '6 slices', '473 ml']);
  assert.deepEqual(scaledReading(reading, 1, 'imperial').ingredients.map(row => [row.amount, row.notes]), [['1 cup', 'sifted'], ['1 can', '14 oz'], ['3 slices', null], ['1 cup', null]]);
});

test('a linked recipe says its own metric figure', () => {
  const content = {
    baseServings: 2, steps: [],
    ingredients: [{ id: 'f', name: 'flour', amount: { us: { value: 1, unit: 'cup' }, metric: { value: 125, unit: 'g' } } }],
  };
  assert.equal(scaledLinked(content, 2, 'metric').ingredients[0].amount, '250 g');
  assert.equal(scaledLinked(content, 1, 'imperial').ingredients[0].amount, '1 cup');
});

test('helpers leave what they cannot read', () => {
  assert.equal(noteRange('1–2 cups', 1, 'cup', 1), null);
  assert.deepEqual(restated('sifted', 1, 'cup', 'metric'), { quantity: 1, unit: 'cup', notes: 'sifted' });
  const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readSystem(storage), 'written');
  saveSystem(storage, 'metric');
});

test('a sentence that gives both scales gets no temperature note', () => {
  for (const sentence of ['Bake at 350°F or 180°C.', 'Bake at 350° or 180°C.', 'Bake at 350 degrees F or 180 degrees C.', 'Bake at 180°C/350°F.', 'Bake at 350F (180C).'])
    for (const system of ['metric', 'imperial'] as const) assert.equal(temperatureNote(sentence, system), null, sentence);
  assert.equal(temperatureNote('Bake at 350°F to 375°F.', 'metric'), '350°F to 375°F is 175–190°C.');
});

test('a weight given after the ingredient\'s name is scaled and said in place of the cup', () => {
  assert.equal(metric('1 cup flour (120 g)', 2), '240 g flour');
  assert.equal(metric('1 cup flour (120 g), sifted'), '120 g flour, sifted');
  assert.equal(imperial('1 cup flour (120 g)', 2), '2 cups flour');
  assert.equal(metric('1 cup flour plus 2 tbsp (16 g) for dusting'), '237 ml flour plus 16 g for dusting');
  assert.equal(metric('1 cup tomatoes (from a 400 g tin)'), '237 ml tomatoes (from a 400 g tin)');
});

test('a counted ingredient of a built-in recipe stays a count in metric', () => {
  const conserve = demoRecipes.find(recipe => recipe.id === 'demo-conserve')!;
  const rows = (factor: number) => Object.fromEntries(scaledLinked(conserve.content as never, factor, 'metric').ingredients.map(row => [row.ingredientId, row.amount]));
  assert.deepEqual([rows(1).apple, rows(2).apple], ['1', '2']);
  assert.equal(rows(1).cranberries, '300 g');
});

test('a choice the device will not keep lasts while the page is open', () => {
  const held = new Map([['julia.recipe-ui.v1:units', 'imperial']]);
  const full = { getItem: (key: string) => held.get(key) ?? null, setItem: () => { throw new Error('QuotaExceededError'); } };
  saveSystem(full, 'metric');
  assert.equal(readSystem(full), 'metric');
  // Refused altogether: the stand-in storage writes nothing and raises nothing.
  const none = { getItem: () => null, setItem: () => {} };
  saveSystem(none, 'imperial');
  assert.equal(readSystem(none), 'imperial');
  const working = { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) };
  saveSystem(working, 'metric');
  assert.equal(readSystem(working), 'metric');
});
