import assert from 'node:assert/strict';
import test from 'node:test';
import { ingredientsFrom, readIngredient, stepWithAmounts } from './step-amounts.js';

const show = (step, ingredients) => stepWithAmounts(step, ingredientsFrom(ingredients)).map(p => p.text ?? ` (${p.amount})`).join('');
const BAKE = '1 cup all-purpose flour\n1 tsp salt\n2 large eggs\n1 cup brown sugar\n1/2 cup white sugar\n3 tbsp olive oil\n1 cup butter, divided\nsalt, to taste';

test('reads the amount and the name of an ingredient line', () => {
  assert.deepEqual(readIngredient('1 1/2 cups all-purpose flour, sifted'), { name: 'all-purpose flour', last: 'flour', amount: '1 1/2 cups' });
  assert.deepEqual(readIngredient('200g butter'), { name: 'butter', last: 'butter', amount: '200g' });
  assert.equal(readIngredient('salt, to taste'), null);
});

test('puts the amount beside the ingredient the step names, and keeps every word', () => {
  assert.equal(show('Combine the flour with the salt.', BAKE), 'Combine the flour (1 cup) with the salt (1 tsp).');
  assert.equal(show('Beat the eggs until pale.', BAKE), 'Beat the eggs (2) until pale.');
  assert.equal(show('Warm the olive oil.', BAKE), 'Warm the olive oil (3 tbsp).');
});

test('a bare word shared by two ingredients is left alone, the full name is not', () => {
  assert.equal(show('Cream the butter with the sugar.', BAKE), 'Cream the butter (1 cup, divided) with the sugar.');
  assert.equal(show('Add the brown sugar.', BAKE), 'Add the brown sugar (1 cup).');
});

test('does not add an amount the step already gives', () => {
  assert.equal(show('Stir in 1 cup of flour.', BAKE), 'Stir in 1 cup of flour.');
  assert.equal(show('Add the flour (1 cup).', BAKE), 'Add the flour (1 cup).');
});

test('a step that names nothing, and no ingredients, come back whole', () => {
  assert.equal(show('Bake for 20 minutes.', BAKE), 'Bake for 20 minutes.');
  assert.equal(show('Combine the flour.', ''), 'Combine the flour.');
});

import { namedIngredients, unnamedRows } from './step-amounts.js';

test('a linked step puts its listed amounts inline and keeps any it could not place', () => {
  const rows = [{ ingredientId: 'a', name: 'Chickpeas', amount: '1 can' }, { ingredientId: 'b', name: 'Extra-virgin olive oil', amount: '2 tbsp' }, { ingredientId: 'c', name: 'Lemon', amount: '1' }];
  const named = namedIngredients(rows);
  const pieces = stepWithAmounts('Toss the chickpeas with the oil.', named);
  assert.equal(pieces.map(p => p.text ?? ` (${p.amount})`).join(''), 'Toss the chickpeas (1 can) with the oil (2 tbsp).');
  assert.deepEqual(unnamedRows(rows, named, pieces).map(r => r.name), ['Lemon']);
});

test('the amount follows a word that belongs to the ingredient', () => {
  assert.equal(show('Whisk lemon juice and olive oil.', BAKE + '\n1 lemon'), 'Whisk lemon juice (1) and olive oil (3 tbsp).');
});

const BANANA = '3 ripe bananas, mashed\n1/3 cup (75g) butter, melted\n3/4 cup packed brown sugar\n1/4 cup white sugar\n1 large egg, beaten\n1 teaspoon vanilla extract';
test('real-site ingredient lines: bracketed metric, packed brown sugar beside white sugar, vanilla for vanilla extract', () => {
  assert.equal(show('Mix the melted butter and brown sugar together.', BANANA), 'Mix the melted butter (1/3 cup) and brown sugar (3/4 cup) together.');
  assert.equal(show('Stir in the egg and vanilla.', BANANA), 'Stir in the egg (1) and vanilla (1 teaspoon).');
  assert.equal(show('Add the sugar.', BANANA), 'Add the sugar.');
  assert.equal(show('Mash the bananas.', BANANA), 'Mash the bananas (3).');
});
