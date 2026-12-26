import assert from 'node:assert/strict';
import test from 'node:test';
import { ingredientsFrom, readIngredient, stepWithAmounts } from './step-amounts.js';

const show = (step, ingredients) => stepWithAmounts(step, ingredientsFrom(ingredients)).map(p => p.text ?? (p.after ? ` (${p.amount})` : `${p.amount} `)).join('');
const BAKE = '1 cup all-purpose flour\n1 tsp salt\n2 large eggs\n1 cup brown sugar\n1/2 cup white sugar\n3 tbsp olive oil\n1 cup butter, divided\nsalt, to taste';

test('reads the amount and the name of an ingredient line', () => {
  assert.deepEqual(readIngredient('1 1/2 cups all-purpose flour, sifted'), { name: 'all-purpose flour', last: 'flour', amount: '1 1/2 cups' });
  assert.deepEqual(readIngredient('200g butter'), { name: 'butter', last: 'butter', amount: '200g' });
  assert.equal(readIngredient('salt, to taste'), null);
});

test('puts the amount beside the ingredient the step names, and keeps every word', () => {
  assert.equal(show('Combine the flour with the salt.', BAKE), 'Combine 1 cup flour with 1 tsp salt.');
  assert.equal(show('Beat the eggs until pale.', BAKE), 'Beat 2 eggs until pale.');
  assert.equal(show('Warm the olive oil.', BAKE), 'Warm 3 tbsp olive oil.');
});

test('a bare word shared by two ingredients is left alone, the full name is not', () => {
  assert.equal(show('Cream the butter with the sugar.', BAKE), 'Cream the butter (1 cup, divided) with the sugar.');
  assert.equal(show('Add the brown sugar.', BAKE), 'Add 1 cup brown sugar.');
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
  assert.equal(pieces.map(p => p.text ?? (p.after ? ` (${p.amount})` : `${p.amount} `)).join(''), 'Toss 1 can chickpeas with 2 tbsp oil.');
  assert.deepEqual(unnamedRows(rows, named, pieces).map(r => r.name), ['Lemon']);
});

test('the amount follows a word that belongs to the ingredient', () => {
  assert.equal(show('Whisk lemon juice and olive oil.', BAKE + '\n1 lemon'), 'Whisk lemon juice (1) and 3 tbsp olive oil.');
});

const BANANA = '3 ripe bananas, mashed\n1/3 cup (75g) butter, melted\n3/4 cup packed brown sugar\n1/4 cup white sugar\n1 large egg, beaten\n1 teaspoon vanilla extract';
test('real-site ingredient lines: bracketed metric, packed brown sugar beside white sugar, vanilla for vanilla extract', () => {
  assert.equal(show('Mix the melted butter and brown sugar together.', BANANA), 'Mix 1/3 cup melted butter and 3/4 cup brown sugar together.');
  assert.equal(show('Stir in the egg and vanilla.', BANANA), 'Stir in 1 egg and 1 teaspoon vanilla.');
  assert.equal(show('Add the sugar.', BANANA), 'Add the sugar.');
  assert.equal(show('Mash the bananas.', BANANA), 'Mash 3 bananas.');
});

test('half the oil keeps its words and takes the amount in brackets', () => {
  assert.equal(show('Warm half the olive oil in a pan.', BAKE), 'Warm half the olive oil (3 tbsp) in a pan.');
});

test('shorthand: chocolate for chocolate chips, nuts for the one nut listed', () => {
  const list = '1 cup semi-sweet chocolate chips\n1/2 cup chopped walnuts\n2 cups flour';
  assert.equal(show('Fold in the chocolate and nuts.', list), 'Fold in 1 cup chocolate and 1/2 cup nuts.');
  assert.equal(show('Fold in the nuts.', list + '\n1/4 cup pecans'), 'Fold in the nuts.');
});

test('tick boxes and bullets copied from a recipe site do not hide an ingredient', () => {
  assert.equal(show('Add the lemon juice and vanilla.', '▢ 1 tablespoon lemon juice\n▢ 1 teaspoon vanilla extract'), 'Add 1 tablespoon lemon juice and 1 teaspoon vanilla.');
  assert.equal(show('Add the salt.', '• 1 tsp salt'), 'Add 1 tsp salt.');
});

test('"juice of 1 lemon" and "zest and juice of 1 lemon" give the lemon juice its amount', () => {
  assert.equal(show('Add the lemon juice and vanilla.', 'Juice of 1 lemon\n1 teaspoon vanilla'), 'Add the lemon juice (1 lemon) and 1 teaspoon vanilla.');
  assert.equal(show('Stir in the lemon zest.', 'Zest and juice of 1/2 lemon'), 'Stir in the lemon zest (1/2 lemon).');
});

test('"a splash of vanilla" keeps its words, and vanilla bean paste is vanilla', () => {
  assert.equal(show('Add the vanilla.', 'a splash of vanilla'), 'Add a splash of vanilla.');
  assert.equal(show('Add the vanilla.', '2 teaspoons vanilla bean paste'), 'Add 2 teaspoons vanilla.');
});

test('the amount goes on the first mention of an ingredient, and later ones stay plain', () => {
  assert.equal(show('Melt the butter, then brown the butter.', '6 tablespoons butter'), 'Melt 6 tablespoons butter, then brown the butter.');
  assert.equal(show('Add the brown sugar and beat until the sugar dissolves.', '1 cup brown sugar'), 'Add 1 cup brown sugar and beat until the sugar dissolves.');
  // A first mention that states its own amount leaves nothing to add later.
  assert.equal(show('Melt 2 tbsp butter, then add the butter to the pan.', '6 tablespoons butter'), 'Melt 2 tbsp butter, then add the butter to the pan.');
});

test('a step that already gives an amount gets no second one, however it writes it', () => {
  assert.equal(show('Stir in ½ cup sugar.', '1 cup sugar'), 'Stir in ½ cup sugar.');
  assert.equal(show('Stir in 1½ cups of the flour.', '2 cups flour'), 'Stir in 1½ cups of the flour.');
  assert.equal(show('Season with a pinch of salt.', '1 tsp salt'), 'Season with a pinch of salt.');
});

test('the amount follows where an unknown word stands between "the" and the name', () => {
  assert.equal(show('Sift the plain flour.', '2 cups flour'), 'Sift the plain flour (2 cups).');
});

test('the amount goes before the whole mention, its modifying words included', () => {
  const list = '6 tablespoons butter\n1/3 cup packed dark brown sugar*\n1/4 cup white sugar';
  assert.equal(show('Beat the butter and brown sugar.', list), 'Beat 6 tablespoons butter and 1/3 cup brown sugar.');
  assert.equal(show('Add the dark brown sugar.', list), 'Add 1/3 cup dark brown sugar.');
  assert.equal(show('Add the all-purpose flour.', '1 cup all-purpose flour'), 'Add 1 cup all-purpose flour.');
  assert.equal(show('Add all purpose flour.', '1 cup all-purpose flour'), 'Add 1 cup all purpose flour.');
  assert.equal(show('Add the flour.', '1 cup all-purpose flour'), 'Add 1 cup flour.');
  assert.equal(show('Sift in the baking soda.', '1 tsp baking soda'), 'Sift in 1 tsp baking soda.');
  assert.equal(show('Sprinkle powdered sugar on top.', '1 cup powdered sugar'), 'Sprinkle 1 cup powdered sugar on top.');
  assert.equal(show('Whip the heavy cream.', '1 cup heavy cream'), 'Whip 1 cup heavy cream.');
  assert.equal(show('Drizzle with extra virgin olive oil.', '2 tbsp extra-virgin olive oil'), 'Drizzle with 2 tbsp extra virgin olive oil.');
});

test('a kind of ingredient the line does not name leaves the step alone, with the amount after', () => {
  assert.equal(show('Add brown sugar.', '1 cup sugar'), 'Add brown sugar (1 cup).');
  assert.equal(show('Stir in olive oil.', '2 tbsp oil'), 'Stir in olive oil (2 tbsp).');
});

test('a measure word in the step is still an amount the step gives', () => {
  assert.equal(show('Drizzle olive oil over the top.', '2 tbsp olive oil'), 'Drizzle 2 tbsp olive oil over the top.');
  assert.equal(show('Add a drizzle of olive oil.', '2 tbsp olive oil'), 'Add a drizzle of olive oil.');
  assert.equal(show('Add pinch salt.', '1 pinch salt'), 'Add pinch salt.');
});
