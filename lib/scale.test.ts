import assert from 'node:assert/strict';
import test from 'node:test';

import { fromStoredRecipe } from './recipe-display.js';
import { SAMPLE_ANSWER } from './recipe-reading/stand-in.js';
import { scaleAmount, scaleLine, scaleStepText, seasonNote, servingsOf, unchangedNote } from './scale.ts';
import { scaledCookStep as cookStep, scaledLinked, scaledReading } from './scaled-recipe.ts';

const table = (rows: [number, string, number, string][]) => {
  for (const [quantity, unit, factor, shown] of rows) assert.equal(scaleAmount(quantity, unit, factor).text, shown, `${quantity} ${unit} x ${factor}`);
};

test('the factor comes from the number the recipe says it makes', () => {
  const made = (words: string | null) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(['4 servings', 'Serves 6', 'Makes 24 cookies', '4 to 6', '1 1/2 loaves', '1 9x5-inch loaf'].map(made), [4, 6, 24, 4, 1.5, 1]);
  assert.deepEqual([null, 'a loaf', '9-inch cake', '9x13 pan', '0'].map(made), [null, null, null, null, null]);
  assert.equal(servingsOf({ kind: 'linked', baseServings: 4 }), 4);
});

test('cups use quarters and thirds; an amount between them takes the nearest, a tie rounding up', () => {
  table([
    [1, 'cup', 1.5, '1½ cups'],
    [1 / 3, 'cup', 2, '⅔ cup'],
    [1, 'cup', 0.75, '¾ cup'],
    [1, 'cup', 0.3, '⅓ cup'],
    // Halfway between ⅓ and ½ is 5/12, which goes up.
    [1, 'cup', 5 / 12, '½ cup'],
    [1, 'cup', 0.875, '1 cup'],
  ]);
});

test('eighths are for teaspoons only, and teaspoons have no thirds', () => {
  table([
    [1, 'teaspoon', 0.5, '½ teaspoon'],
    [0.25, 'teaspoon', 0.5, '⅛ teaspoon'],
    [1, 'teaspoon', 1 / 3, '¼ teaspoon'],
    // Halfway between ½ and ¾ goes up.
    [1, 'teaspoon', 0.625, '¾ teaspoon'],
    [0.125, 'teaspoon', 0.5, '⅛ teaspoon'],
    [1, 'tsp', 1.5, '1½ tsp'],
  ]);
});

test('tablespoons are whole or half, and anything finer is said in teaspoons', () => {
  table([
    [1, 'tablespoon', 0.5, '1½ teaspoons'],
    [3, 'tablespoon', 0.5, '1½ tablespoons'],
    [1, 'tablespoon', 1.25, '3¾ teaspoons'],
    [2, 'tbsp', 0.25, '1½ tsp'],
    // A cup amount too small for cups steps down.
    [0.25, 'cup', 0.5, '2 tablespoons'],
    [1 / 3, 'cup', 0.5, '8 teaspoons'],
  ]);
});

test('other units and counted things are whole or halves only', () => {
  table([
    [2, '', 1.5, '3'],
    [1, '', 1.5, '1½'],
    [1, '', 1 / 3, '½'],
    [1, 'clove', 1.25, '1½ cloves'],
    [1, 'can', 1.2, '1 can'],
    [125, 'g', 1.5, '187½ g'],
    [1, 'gram', 1 / 3, '½ gram'],
  ]);
});

// US customary kitchen measures, NIST Handbook 44, Appendix C.
test('amounts step up to the larger measure, and down again when the larger one does not fit', () => {
  table([
    [1, 'teaspoon', 3, '1 tablespoon'],
    [2, 'tablespoon', 2, '¼ cup'],
    [3, 'tablespoon', 2, '6 tablespoons'],
    [8, 'tablespoon', 2, '1 cup'],
    [1, 'cup', 2, '1 pint'],
    [2, 'cup', 2, '1 quart'],
    [3, 'cup', 2, '3 pints'],
    [3, 'cup', 1.5, '4½ cups'],
    [1, 'pint', 2, '1 quart'],
    [1, 'quart', 0.25, '1 cup'],
    [8, 'oz', 2, '1 lb'],
    [8, 'ounce', 3, '1½ pounds'],
    [1, 'pound', 0.25, '4 ounces'],
    [8, 'fl oz', 2, '16 fl oz'],
  ]);
});

test('an ingredient line keeps its words and changes every amount in them', () => {
  const lines: [string, number, string][] = [
    ['1 cup unsalted butter, softened', 2, '1 pint unsalted butter, softened'],
    ['1/2 cup sugar', 2, '1 cup sugar'],
    ['1 1/2 cups (190g) flour', 2, '3 cups (380g) flour'],
    ['1 cup plus 2 tablespoons milk', 2, '1 pint plus ¼ cup milk'],
    ['2 eggs', 1.5, '3 eggs'],
    ['1 large egg', 2, '2 large eggs'],
    ['2 eggs', 0.5, '1 egg'],
    ['2 cloves garlic, minced', 0.5, '1 clove garlic, minced'],
    ['1 (14 oz) can tomatoes', 2, '2 (14 oz) cans tomatoes'],
    ['2-3 tsp vanilla', 2, '4-6 tsp vanilla'],
    ['1 to 2 cups stock', 2, '1 to 2 pints stock'],
    ['Juice of 1 lemon', 2, 'Juice of 2 lemons'],
    ['- 3 tbsp oil', 2, '- 6 Tbsp oil'],
    ['1 9-inch pie crust', 2, '2 9-inch pie crusts'],
    ['1 egg plus 2 tablespoons milk', 2, '2 eggs plus ¼ cup milk'],
    ['Salt: 1 teaspoon', 2, 'Salt: 2 teaspoons'],
    ['About 2 cups stock', 0.5, 'About 1 cup stock'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, `${line} x ${factor}`);
});

test('a line with no number stays as it is, and so does every line at the original size', () => {
  for (const line of ['a pinch of salt', 'Salt, to taste', 'For the dough:', '9-inch pie crust', '']) assert.equal(scaleLine(line, 3), line);
  for (const line of ['1/2 cup sugar', '3 teaspoons oil', '1.3 cups milk']) assert.equal(scaleLine(line, 1), line);
});

test('amounts written in a step change too, but not temperatures, times, pan sizes or per-item scoops', () => {
  assert.equal(scaleStepText('Add 1/2 cup water and 2 eggs.', 2, ['eggs']), 'Add 1 cup water and 4 eggs.');
  const kept = 'Heat the oven to 350°F. Bake 25 minutes in a 9x13 pan. Scoop 2 tablespoons per cookie into 12 muffin cups. Warm in a 2 quart saucepan.';
  assert.equal(scaleStepText(kept, 2, []), kept);
});

test('salt, spices and leavening say season to taste past twice the recipe', () => {
  const past = (name: string) => seasonNote(name, 3);
  for (const name of ['1/4 teaspoon salt', 'ground cinnamon', 'baking soda', 'baking powder', 'instant yeast', 'black pepper', 'salt and pepper', 'ground cloves'])
    assert.equal(past(name), 'season to taste', name);
  for (const name of ['unsalted butter', 'bell pepper', 'garlic cloves', 'flour', 'eggs']) assert.equal(past(name), null, name);
  assert.equal(seasonNote('salt', 2), null);
});

test('pan size, oven temperature and time are named as not changed only where the recipe mentions them', () => {
  assert.equal(unchangedNote('Heat the oven to 350°F. Bake for 25 minutes in a 9-inch pan.', 2), 'Pan size, oven temperature and cooking time were not changed.');
  assert.equal(unchangedNote('Bake at 180 degrees.', 2), 'Oven temperature was not changed.');
  assert.equal(unchangedNote('Simmer for 1 hour.', 0.5), 'Cooking time was not changed.');
  assert.equal(unchangedNote('Stir well.', 2), null);
  assert.equal(unchangedNote('Bake for 25 minutes.', 1), null);
});

const stored = {
  id: 'r', createdAt: '', title: 'Shortbread',
  ingredients: '1 cup butter\n1/2 cup sugar\n2 teaspoons lemon zest\n2 cups flour\n1/4 teaspoon salt',
  steps: 'Beat the butter with half the sugar until pale.\nMix in the lemon zest, then stir in the flour and salt.\nDust with flour.\nAdd more flour.\nScatter the rest of the sugar.',
};

test('a reading shows scaled amounts, and cook mode puts them in front of the ingredient', () => {
  const content = { kind: 'written' as const, ingredients: stored.ingredients, steps: stored.steps, reading: { version: 1 as const, ...SAMPLE_ANSWER } };
  assert.deepEqual(scaledReading(content.reading, 2).ingredients.map(row => row.amount), ['1 pint', '1 cup', '4 teaspoons', '1 quart', '½ teaspoon']);
  const { pieces, rows } = cookStep(content, { id: 'written-0', instruction: 'Beat the butter with half the sugar until pale.' }, 2);
  assert.deepEqual(pieces.filter(piece => piece.amount).map(piece => piece.amount), ['1 pint', '½ cup']);
  assert.deepEqual(rows!.map(row => row.amount), ['1 pint', '½ cup']);
});

test('a counted ingredient still takes its amount when doubling makes it plural', () => {
  const reading = { version: 1 as const, ingredients: [{ id: 'b', line: 0, quantity: 1, unit: null, name: 'banana', notes: 'mashed' }], steps: [{ line: 0, uses: [{ ingredientId: 'b', share: 1 }] }] };
  const said = (content: Parameters<typeof cookStep>[0], factor: number) => cookStep(content, { id: 'written-0', instruction: 'Beat in the mashed banana.' }, factor)
    .pieces.map(piece => piece.amount ?? piece.text).join('|');
  assert.equal(said({ ingredients: '1 mashed banana', steps: '', reading }, 2), 'Beat in |2|mashed bananas.');
  assert.equal(said({ ingredients: '1 mashed banana', steps: '' }, 2), 'Beat in |2|mashed bananas.');
});

test('a range that would land in two measures keeps one, in cook mode too', () => {
  const { pieces } = cookStep({ ingredients: '2-3 tsp vanilla', steps: '' }, { id: 'written-0', instruction: 'Add the vanilla.' }, 2);
  assert.deepEqual(pieces.filter(piece => piece.amount).map(piece => piece.amount), ['4-6 tsp']);
});

test('scaling never changes the recipe it was given', () => {
  const recipe = fromStoredRecipe({ ...stored, reading: { version: 1, ...SAMPLE_ANSWER } });
  const before = JSON.stringify(recipe);
  scaledReading(recipe.content.reading!, 3);
  cookStep(recipe.content, { id: 'written-0', instruction: 'Beat the butter.' }, 3);
  const linked = { baseServings: 4, ingredients: [{ id: 'f', name: 'flour', amount: { us: { value: 1, unit: 'cup' } } }], steps: [] };
  assert.equal(scaledLinked(linked, 1.5).ingredients[0].amount, '1½ cups');
  assert.equal(JSON.stringify(recipe), before);
});
