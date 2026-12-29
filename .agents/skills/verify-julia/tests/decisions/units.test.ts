import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from '../../../../../lib/scale.ts';
import { scaledCookStep } from '../../../../../lib/scaled-recipe.ts';
import { readSystem, saveSystem, temperatureNote } from '../../../../../lib/units.ts';

const metric = (line: string, factor = 1) => scaleLine(line, factor, 'metric');

test('Cups, spoons and fluid ounces become exact whole millilitres.', () => {
  assert.deepEqual(['1 cup milk', '1 tablespoon oil', '1 tsp vanilla', '8 fl oz cream', '1/8 tsp salt'].map(line => metric(line)),
    ['237 ml milk', '15 ml oil', '5 ml vanilla', '237 ml cream', '1 ml salt']);
});

test('Ounces and pounds become exact whole grams.', () => {
  assert.deepEqual(['1 oz yeast', '1 lb beef', '1 lb 4 oz flour', '1 (14 oz) can tomatoes'].map(line => metric(line)),
    ['28 g yeast', '454 g beef', '567 g flour', '1 (397 g) can tomatoes']);
});

test('In Metric a cup or spoon of an ingredient Julia is sure of is said as an estimate, "about 120 g"; the recipe\'s own weight always wins; unsure ones stay in ml.', () => {
  assert.deepEqual(['1 cup flour', '1 cup (120 g) flour', '1 cup (4.5 oz) flour', '1 cup oil'].map(line => scaleLine(line, 1, 'metric', true)),
    ['about 125 g flour', '120 g flour', '128 g flour', '237 ml oil']);
  // Doubled, in the recipe and in cook mode, with cups, millilitres and grams on one line.
  const line = '1 cup flour (240 ml / 120 g)';
  assert.equal(scaleLine(line, 2, 'metric', true), '240 g flour');
  const instruction = 'Add the flour.';
  const reading = { version: 1 as const, ingredients: [{ id: 'i', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] };
  const { pieces } = scaledCookStep({ ingredients: line, steps: instruction, reading }, { id: 'written-0', instruction }, 2, 'metric');
  assert.deepEqual(pieces.flatMap(piece => piece.amount ?? []), ['240 g']);
});

test('Things that are counted, such as 2 cloves and 3 slices, stay as they are.', () => {
  for (const line of ['2 cloves garlic', '3 slices bacon', '2 eggs', '1 stick butter', 'a pinch of salt'])
    for (const system of ['metric', 'imperial'] as const) assert.equal(scaleLine(line, 1, system), line);
});

test('Temperatures are said in the other scale, rounded to 5 degrees, and the step keeps its words.', () => {
  const instruction = 'Heat the oven to 350°F and bake.';
  assert.equal(temperatureNote(instruction, 'metric'), '350°F is 175°C.');
  assert.equal(temperatureNote('Preheat to 180°C.', 'imperial'), '180°C is 355°F.');
  const { pieces } = scaledCookStep({ ingredients: '1 cup milk', steps: instruction }, { id: 'written-0', instruction }, 1, 'metric');
  assert.deepEqual(pieces, [{ text: instruction }]);
});

test('Changing the servings and the units together converts the exact scaled amount, not a rounded one.', () => {
  // 1.5 teaspoons is 7.39 ml; scaled from the rounded kitchen measure it would differ.
  assert.equal(metric('1 tsp salt', 1.5), '7 ml salt');
  assert.equal(metric('1 cup milk', 3), '710 ml milk');
});

test('Julia remembers the choice of units on this device.', () => {
  const held = new Map<string, string>();
  const storage = { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) };
  assert.equal(readSystem(storage), 'written');
  saveSystem(storage, 'metric');
  assert.equal(readSystem(storage), 'metric');
});
