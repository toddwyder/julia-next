// Scaled eggs are whole wherever an amount is shown, and the amounts in an ingredient's own note
// change with it. The rows are as the AI reading stored them for two real recipes.
import assert from 'node:assert/strict';
import test from 'node:test';

import { isEgg, scaleLine } from './scale.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import type { Reading } from './recipe-reading/shape.js';
import { itemsFromRecipe } from './shopping/from-recipe.ts';

const ingredients = '3/4 cup (170g/12 Tbsp) unsalted butter, melted\n1 large egg + 1 egg yolk, at room temperature';
const steps = 'Whisk in the egg.';
const reading: Reading = {
  version: 1,
  ingredients: [
    { id: 'b', line: 0, quantity: 0.75, unit: 'cup', name: 'unsalted butter', notes: '170g/12 Tbsp, melted' },
    { id: 'e', line: 1, quantity: 1, unit: null, name: 'egg', notes: 'large + 1 egg yolk, at room temperature' },
  ],
  steps: [{ line: 0, uses: [{ ingredientId: 'e', share: 1 }] }],
};
const content = { kind: 'written' as const, ingredients, steps, reading };
const rows = (factor: number) => scaledReading(reading, factor, 'written', ingredients).ingredients.map(row => [row.amount, row.name, row.notes]);

test('a note’s other measures and added yolk change with the servings', () => {
  assert.deepEqual(rows(2), [['1½ cups', 'unsalted butter', '340g/1½ cups, melted'], ['2', 'eggs', 'large + 2 egg yolks, at room temperature']]);
  assert.deepEqual(rows(1), [['¾ cup', 'unsalted butter', '170g/12 Tbsp, melted'], ['1', 'egg', 'large + 1 egg yolk, at room temperature']]);
  assert.deepEqual(rows(0.5)[1], ['1', 'egg', 'large + 1 egg yolk, at room temperature']);
  // Six tablespoons, not five: the "+" of the grown measure is not scaled again.
  assert.equal(rows(0.5)[0][2], '85g/¼ cup + 2 Tbsp, melted');
  assert.equal(scaleLine('1 large egg + 1 egg yolk, at room temperature', 2), '2 large eggs + 2 egg yolks, at room temperature');
});

test('the checklist and cook mode show the same whole number as the recipe screen', () => {
  const [, egg] = itemsFromRecipe({ id: 'r', title: 'Cookies', content }, 0.5);
  assert.deepEqual([egg.name, egg.amount, egg.quantity], ['egg', '1', 1]);
  const cooked = scaledCookStep(content, { id: 'written-0', instruction: steps }, 0.5);
  assert.deepEqual([cooked.pieces.find(piece => piece.amount)?.amount, cooked.rows?.[0].amount], ['1', '1']);
});

test('only eggs, yolks and whites are rounded', () => {
  for (const name of ['egg', 'large eggs', 'egg yolk', 'egg whites', 'Clarence Court egg', 'yolks']) assert.equal(isEgg(name), true, name);
  for (const name of ['eggplant', 'egg noodles', 'white onion', 'egg tomatoes']) assert.equal(isEgg(name), false, name);
  assert.deepEqual([scaleLine('1-2 eggs', 0.5), scaleLine('3 Clarence Court eggs as fresh as possible', 0.5), scaleLine('2 white onions', 1.25)],
    ['1 egg', '2 Clarence Court eggs as fresh as possible', '2½ white onions']);
});

test('a note’s grown amount said with a “+” is grown only once, and its added yolk once', () => {
  const note = (notes: string) => scaledReading({ version: 1, steps: [], ingredients: [{ id: 'y', line: 0, quantity: 1, unit: 'pot', name: 'yoghurt', notes }] }, 2).ingredients[0].notes;
  assert.equal(note('7 tablespoons'), '¾ cup + 2 tablespoons');
  assert.equal(note('7 tablespoons, thick + 1 egg yolk'), '¾ cup + 2 tablespoons, thick + 2 egg yolks');
});

test('a note’s own amounts are grown once and its added amounts once', () => {
  const butter = (notes: string, factor: number, system?: 'metric') => scaledReading({ version: 1, steps: [], ingredients: [{ id: 'b', line: 0, quantity: 1, unit: 'cup', name: 'butter', notes }] }, factor, system).ingredients[0].notes;
  // [note, doubled, halved]
  const rows = [
    ['+ 3 tablespoons', '+ ¼ cup + 2 tablespoons', '+ 1½ tablespoons'],
    ['melted + 2 tablespoons', 'melted + ¼ cup', 'melted + 1 tablespoon'],
    ['1 stick, plus 2 tablespoons for the pan', '2 sticks, plus ¼ cup for the pan', '½ stick, plus 1 tablespoon for the pan'],
    ['7 tablespoons, plus 7 tablespoons', '¾ cup + 2 tablespoons, plus ¾ cup + 2 tablespoons', '3½ tablespoons, plus 3½ tablespoons'],
  ];
  for (const [notes, doubled, halved] of rows) assert.deepEqual([butter(notes, 2), butter(notes, 0.5)], [doubled, halved], notes);
  assert.equal(butter('melted + 2 tablespoons', 2, 'metric'), 'melted + 59 ml');
  // In metric the note's first figure restates the row's amount, so only the addition is left.
  assert.equal(butter('7 tablespoons, plus 7 tablespoons', 2, 'metric'), 'plus 207 ml');
  // What follows an addition after a comma is the note's own again.
  assert.equal(butter('melted + 2 tablespoons, 50 g', 2), 'melted + ¼ cup, 100 g');
});
