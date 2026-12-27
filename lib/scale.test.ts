import assert from 'node:assert/strict';
import test from 'node:test';

import { fromStoredRecipe } from './recipe-display.js';
import { SAMPLE_ANSWER } from './recipe-reading/stand-in.js';
import { scaleAmount, scaleLine, scaleStepText, seasonNote, servingsOf, servingsText, unchangedNote, stepSeasonings } from './scale.ts';
import { demoRecipes } from './recipe-demo-data.js';
import { scaledCookStep as cookStep, scaledLinked, scaledReading, type Linked } from './scaled-recipe.ts';

const table = (rows: [number, string, number, string][]) => {
  for (const [quantity, unit, factor, shown] of rows) assert.equal(scaleAmount(quantity, unit, factor).text, shown, `${quantity} ${unit} x ${factor}`);
};

test('the factor comes from the number the recipe says it makes', () => {
  const made = (words: string | null) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(['4 servings', 'Serves 6', 'Makes 24 cookies', '4 to 6', '1 1/2 loaves', '1 9x5-inch loaf'].map(made), [4, 6, 24, 4, 1.5, 1]);
  assert.deepEqual([null, 'a loaf', '9-inch cake', '9x13 pan', '0'].map(made), [null, null, null, null, null]);
  assert.equal(servingsOf({ kind: 'linked', baseServings: 4 }), 4);
});

test('a recipe written in pints or quarts keeps its own measure while it can', () => {
  table([
    [1, 'pint', 2, '2 pints'],
    [1, 'quart', 4, '4 quarts'],
    [1, 'quart', 0.25, '1 cup'],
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
    [2, 'tbsp', 0.25, '1½ tsp'],
    [0.25, 'cup', 0.5, '2 tablespoons'],
  ]);
});

// The owner's rule: the largest cup measure first, then tablespoons, then
// teaspoons, and never more than two of them.
test('an amount no one measure holds is said in two, never as a heap of small spoons', () => {
  table([
    [1, 'teaspoon', 3, '1 tablespoon'],
    [2, 'tablespoon', 2, '¼ cup'],
    [4, 'tablespoon', 2, '½ cup'],
    [6, 'tablespoon', 2, '¾ cup'],
    [8, 'tablespoon', 2, '1 cup'],
    [3, 'tablespoon', 2, '¼ cup + 2 tablespoons'],
    [3, 'tablespoon', 3, '½ cup + 1 tablespoon'],
    [2.25, 'tablespoon', 3, '6½ tablespoons + ¾ teaspoon'],
    [2, 'teaspoon', 2, '1 tablespoon + 1 teaspoon'],
    [1, 'tablespoon', 1.25, '1 tablespoon + ¾ teaspoon'],
    [1 / 3, 'cup', 0.5, '2½ tablespoons + ½ teaspoon'],
    [1, 'cup', 0.875, '¾ cup + 2 tablespoons'],
    [3, 'tbsp', 3, '½ cup + 1 Tbsp'],
  ]);
  for (let sixths = 1; sixths <= 60; sixths++) for (const unit of ['teaspoon', 'tablespoon', 'cup']) {
    const said = scaleAmount(1, unit, sixths / 6).text;
    assert.ok(said.split(' + ').length <= 2, said);
    assert.doesNotMatch(said, /(?:[4-9]|\d\d)[⅛¼½¾]? teaspoon/, said);
  }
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
test('sixteen ounces and more are said in pounds and ounces', () => {
  table([
    [8, 'oz', 2, '1 lb'],
    [10, 'oz', 2, '1 lb 4 oz'],
    [8, 'ounce', 3, '1 lb 8 oz'],
    [1, 'lb', 1.5, '1 lb 8 oz'],
    [1, 'pound', 2, '2 pounds'],
    [1, 'pound', 0.25, '4 ounces'],
    [8, 'fl oz', 2, '16 fl oz'],
  ]);
});

test('an ingredient line keeps its words and changes every amount in them', () => {
  const lines: [string, number, string][] = [
    ['1 cup unsalted butter, softened', 2, '2 cups unsalted butter, softened'],
    ['1/2 cup sugar', 2, '1 cup sugar'],
    ['1 1/2 cups (190g) flour', 2, '3 cups (380g) flour'],
    ['1 cup plus 2 tablespoons milk', 2, '2¼ cups milk'],
    ['2 eggs', 1.5, '3 eggs'],
    ['1 large egg', 2, '2 large eggs'],
    ['2 eggs', 0.5, '1 egg'],
    ['2 cloves garlic, minced', 0.5, '1 clove garlic, minced'],
    ['1 (14 oz) can tomatoes', 2, '2 (14 oz) cans tomatoes'],
    ['2-3 tsp vanilla', 2, '1 Tbsp + 1 tsp–2 Tbsp vanilla'],
    ['1 to 2 cups stock', 2, '2 to 4 cups stock'],
    ['1-1 1/4 cups stock', 2, '2-2½ cups stock'],
    ['1-2 eggs', 2, '2-4 eggs'],
    ['0 cups stock', 2, '0 cups stock'],
    ['1/0 cup stock', 2, '1/0 cup stock'],
    ['⅙ cup honey', 2, '⅓ cup honey'],
    ['2 Tbls. butter', 2, '¼ cup butter'],
    ['2 Tbs. butter', 2, '¼ cup butter'],
    ['2 pts. stock', 2, '4 pints stock'],
    ['Juice of 1 lemon', 2, 'Juice of 2 lemons'],
    ['- 3 tbsp oil', 2, '- ¼ cup + 2 Tbsp oil'],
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
  assert.deepEqual(scaledReading(content.reading, 2).ingredients.map(row => row.amount), ['2 cups', '1 cup', '1 tablespoon + 1 teaspoon', '4 cups', '½ teaspoon']);
  const { pieces, rows } = cookStep(content, { id: 'written-0', instruction: 'Beat the butter with half the sugar until pale.' }, 2);
  assert.deepEqual(pieces.filter(piece => piece.amount).map(piece => piece.amount), ['2 cups', '½ cup']);
  assert.deepEqual(rows!.map(row => row.amount), ['2 cups', '½ cup']);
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
  assert.deepEqual(pieces.filter(piece => piece.amount).map(piece => piece.amount), ['1 Tbsp + 1 tsp–2 Tbsp']);
});

test('temperatures and times are never rewritten, however they are spelled', () => {
  const kept = [
    'Heat oven to 180 C', 'Heat oven to 180C.', 'Heat oven to 180 c', 'Bake at 180°C', 'Bake at 180 ° C', 'Bake at 180 degrees C',
    'Bake at 180 deg C', 'Bake at 350 F', 'Bake at 350°F.', 'Bake at 350 degrees', 'Bake at 350 degrees Fahrenheit', 'Roast at 200C/400F',
    'Roast at 180-200 C', 'Set to 180 C fan', 'Gas mark 4', 'Bake for 20 minutes', 'Bake 20-25 mins', 'Simmer 1 1/2 hrs', 'Rest 30 seconds', 'Chill 2 h',
  ];
  for (const words of kept) for (const factor of [0.5, 2, 3]) {
    assert.equal(scaleStepText(words, factor, ['eggs']), words);
    assert.equal(scaleLine(words, factor), words);
  }
});

test('a step and the ingredient list say the same amount', () => {
  const said = (words: string) => scaleStepText(words, 2, ['eggs']);
  assert.equal(said('Add 1 cup water to the bowl.'), 'Add 2 cups water to the bowl.');
  assert.equal(said('Whisk into 1 cup milk in a pan.'), 'Whisk into 2 cups milk in a pan.');
  assert.equal(said('Add 1-2 eggs.'), 'Add 2-4 eggs.');
  assert.equal(said('Add 1 to 1 1/4 cups stock.'), 'Add 2 to 2½ cups stock.');
  for (const vessel of ['Use a 2 quart saucepan.', 'Use a 2-quart baking dish.', 'Fill a 1/4 cup measure.', 'Divide among 12 cups.'])
    assert.equal(said(vessel), vessel);
});

test('cook mode takes every ordinary quantity without failing', () => {
  const quantities = ['1,000 g', '2,500 ml', '2 Tbls.', '2 pts.', '⅙ cup', '0 cups', '1-1 1/4 cups', '1/0 cup', '1 1/2 lb', '2 (14 oz) cans', 'a pinch of', '3 to 4 tbsp', '.5 tsp'];
  for (const quantity of quantities) for (const factor of [1, 0.5, 2, 3]) {
    const content = { ingredients: `${quantity} flour`, steps: 'Add the flour.' };
    assert.doesNotThrow(() => cookStep(content, { id: 'written-0', instruction: 'Add the flour.' }, factor), `${quantity} x ${factor}`);
  }
  const amounts = (ingredients: string) => cookStep({ ingredients, steps: '' }, { id: 'written-0', instruction: 'Add the flour.' }, 2).pieces.flatMap(piece => piece.amount ?? []);
  assert.deepEqual(amounts('1,000 g flour'), ['2,000 g']);
  assert.deepEqual(cookStep({ ingredients: '1,000 g flour', steps: '' }, { id: 'written-0', instruction: 'Add the flour.' }, 1).pieces.flatMap(piece => piece.amount ?? []), ['1,000 g']);
  assert.deepEqual(amounts('2 Tbls. flour'), ['¼ cup']);
  assert.deepEqual(amounts('3 tbsp flour'), ['¼ cup + 2 Tbsp']);
});

test('a yield that is not a sensible number offers half, double and triple, and a half serving is said honestly', () => {
  for (const words of ['-4 servings', '1/0', '5000 cookies']) assert.equal(servingsOf({ kind: 'written', yield: words }), null, words);
  assert.equal(servingsOf({ kind: 'written', yield: '1 1/2' }), 1.5);
  assert.deepEqual([0.75, 1.5, 8, 2.25].map(servingsText), ['¾', '1½', '8', '2¼']);
});

test('spices, herbs, chilies and salts all say season to taste', () => {
  const seasonings = [
    'onion powder', 'garlic powder', 'star anise', 'smoked paprika', 'chipotle in adobo', 'bay leaves', 'dried dill', 'fennel seeds',
    'flaky sea salt', 'kosher salt', 'chilli flakes', 'green chilies', 'five-spice', "za'atar", 'saffron', 'sumac', 'dry mustard',
    'celery seed', 'mace', 'dried mint', 'fresh rosemary', 'fresh parsley', 'Italian seasoning',
  ];
  for (const name of seasonings) assert.equal(seasonNote(name, 3), 'season to taste', name);
  for (const name of ['salted butter', 'red bell pepper', '3 cloves garlic', 'garlic', 'onion', 'mustard greens', 'sausage']) assert.equal(seasonNote(name, 3), null, name);
});

test('every demonstration recipe scales without a broken number or a changed temperature', () => {
  const temperatures = (words: string) => words.match(/\d+\s*(?:°|degrees)\s*[FC]?/g) ?? [];
  for (const recipe of demoRecipes) for (const factor of [0.5, 2, 3]) {
    const { content } = recipe;
    if (content.kind !== 'linked') continue;
    const shown = JSON.stringify(scaledLinked(content as Linked, factor));
    assert.doesNotMatch(shown, /NaN|Infinity|undefined/, `${recipe.title} x ${factor}`);
    for (const step of content.steps as { instruction: string }[]) {
      const scaled = scaleStepText(step.instruction, factor, []);
      assert.doesNotMatch(scaled, /NaN|Infinity/);
      assert.deepEqual(temperatures(scaled), temperatures(step.instruction), recipe.title);
    }
  }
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

// ---- review round 2: each with the reviewer's own input, and the words the screen shows.

/** A step of a written recipe as cook mode says it. */
function cooked(ingredients: string, instruction: string, factor: number, reading?: Parameters<typeof cookStep>[0]['reading']) {
  const { pieces } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor);
  return pieces.map(piece => (piece.amount ? piece.after ? ` (${piece.amount})` : `${piece.amount} ` : piece.text)).join('');
}

test('a mixed amount is one amount, in the list and in the step', () => {
  const rows: [string, number, string, string][] = [
    ['1 lb 4 oz flour', 2, '2 lb 8 oz flour', 'Add 2 lb 8 oz flour.'],
    ['1 lb 10 oz flour', 2, '3 lb 4 oz flour', 'Add 3 lb 4 oz flour.'],
    ['1 cup + 2 tbsp flour', 2, '2¼ cups flour', 'Add 2¼ cups flour.'],
    ['1 cup 2 tbsp flour', 2, '2¼ cups flour', 'Add 2¼ cups flour.'],
  ];
  for (const [line, factor, listed, step] of rows) {
    assert.equal(scaleLine(line, factor), listed);
    assert.equal(cooked(line, 'Add the flour.', factor), step);
  }
  assert.equal(cooked('1 lb 4 oz flour', 'Add the flour.', 1), 'Add 1 lb 4 oz flour.');
  assert.equal(scaleStepText('Add 1 lb 10 oz flour.', 2, []), 'Add 3 lb 4 oz flour.');
  assert.equal(scaleLine('1 lb. 4 oz. flour', 2), '2 lb 8 oz flour');
});

test('the size of a pan, a temperature and a time are never scaled, and the note says so', () => {
  const rows: [string, string][] = [
    ['Grease a 6 cup Bundt pan.', 'Pan size was not changed.'],
    ['Use a 2 quart Dutch oven.', 'Pan size was not changed.'],
    ['Butter a 6 cup ring mold.', 'Pan size was not changed.'],
    ['Bake at 30 c.', 'Oven temperature was not changed.'],
    ['Bake for 2 h.', 'Cooking time was not changed.'],
  ];
  for (const [words, note] of rows) {
    assert.equal(scaleStepText(words, 2, []), words);
    assert.equal(scaleLine(words, 2), words);
    assert.equal(unchangedNote(words, 2), note);
  }
  assert.equal(scaleStepText('Add 1 cup pan juices to 2 c water.', 2, []), 'Add 2 cups pan juices to 4 cups water.');
});

test('a weight in a tin or a jar is the ingredient itself, and grows', () => {
  assert.equal(scaleLine('400 g tin tomatoes', 2), '800 g tin tomatoes');
  assert.equal(scaleLine('8 oz jar salsa', 2), '1 lb jar salsa');
});

test('a reading scales the count of a package and leaves its size', () => {
  const reading = { version: 1 as const, ingredients: [{ id: 't', line: 0, quantity: 1, unit: 'can', name: 'tomatoes', notes: '14 oz can' }], steps: [{ line: 0, uses: [{ ingredientId: 't', share: 1 }] }] };
  const [row] = scaledReading(reading, 2).ingredients;
  assert.deepEqual([row.amount, row.name, row.notes], ['2 cans', 'tomatoes', '14 oz can']);
  assert.equal(cooked('1 (14 oz) can tomatoes', 'Add the tomatoes.', 2, reading), 'Add 2 cans tomatoes.');
});

test('a range keeps both ends, each said by the same unit rules', () => {
  const reading = { version: 1 as const, ingredients: [{ id: 's', line: 0, quantity: 1, unit: 'cup', name: 'stock', notes: '1–2 cups' }], steps: [{ line: 0, uses: [{ ingredientId: 's', share: 1 }] }] };
  const [row] = scaledReading(reading, 2).ingredients;
  assert.deepEqual([row.amount, row.notes], ['2–4 cups', null]);
  assert.deepEqual(scaledReading(reading, 2).steps.get('written-0')!.map(used => [used.amount, used.notes]), [['2–4 cups', null]]);
  assert.equal(cooked('1–2 cups stock', 'Add the stock.', 2, reading), 'Add 2–4 cups stock.');
  const lines: [string, string, string][] = [
    ['7–8 Tbsp oil', '¾ cup + 2 Tbsp–1 cup oil', 'Add ¾ cup + 2 Tbsp–1 cup oil.'],
    ['8–10 oz oil', '1 lb–1 lb 4 oz oil', 'Add 1 lb–1 lb 4 oz oil.'],
  ];
  for (const [line, listed, step] of lines) {
    assert.equal(scaleLine(line, 2), listed);
    assert.equal(cooked(line, 'Add the oil.', 2), step);
  }
});

test('a fraction slash is a fraction and a minus sign between numbers is a range', () => {
  assert.equal(scaleLine('1⁄2 cup milk', 2), '1 cup milk');
  assert.equal(cooked('1⁄2 cup milk', 'Add the milk.', 2), 'Add 1 cup milk.');
  assert.equal(scaleStepText('Add 1⁄2 cup milk.', 2, []), 'Add 1 cup milk.');
  assert.equal(scaleLine('1−2 cups milk', 2), '2-4 cups milk');
  assert.equal(cooked('1−2 cups milk', 'Add the milk.', 2), 'Add 2-4 cups milk.');
  // "1-1/2" is one and a half, not a range that runs downward.
  assert.equal(scaleLine('1-1/2 cups milk', 2), '3 cups milk');
  assert.equal(cooked('1-1/2 cups milk', 'Add the milk.', 2), 'Add 3 cups milk.');
});

test('a yield in dozens counts the things', () => {
  const made = (words: string) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(['Makes 2 dozen cookies', 'a dozen', 'Makes one dozen rolls', 'half a dozen', '2 1/2 dozen', '100 dozen'].map(made), [24, 12, 12, 6, 30, null]);
});

test('a seasoning the step already measures still says season to taste', () => {
  const said = (factor: number) => stepSeasonings('1 teaspoon salt\n2 cups flour\n1 tsp ground cinnamon', 'Add 1 teaspoon salt.', factor);
  assert.deepEqual([said(3), said(2)], [['salt'], []]);
});


test('a sentence keeps its full stop after a scaled amount', () => {
  assert.equal(scaleStepText('Add 1 cup. Then add 1 tbsp.', 2, []), 'Add 2 cups. Then add 2 Tbsp.');
  assert.equal(scaleStepText('Add 2 tbsp. of oil.', 2, []), 'Add ¼ cup of oil.');
});

// ---- final round: cook mode prints what the ingredient list says.

test('cook mode says exactly the amount the ingredient list says', () => {
  const rows: [string, string, string][] = [
    ['.5 tsp salt', 'salt', '1 tsp'],
    ['0.5 tsp salt', 'salt', '1 tsp'],
    ['1.5 tsp salt', 'salt', '1 Tbsp'],
    ['1,5 tsp salt', 'salt', '1 Tbsp'],
    ['2 pt. water', 'water', '4 pints'],
    ['2 qt. stock', 'stock', '4 quarts'],
    ['1 tbsp. oil', 'oil', '2 Tbsp'],
    ['1 tsp. vanilla', 'vanilla', '2 tsp'],
    ['8 oz. chocolate', 'chocolate', '1 lb'],
    ['1 lb. beef', 'beef', '2 lb'],
    ['1-2 eggs', 'eggs', '2-4'],
    ['100 cups broth', 'broth', '200 cups'],
    ['10-12 oz pasta', 'pasta', '1 lb 4 oz–1 lb 8 oz'],
    ['2 (14 oz) cans tomatoes', 'tomatoes', '4 cans'],
    ['(optional) 2 tbsp butter', 'butter', '¼ cup'],
    ['2 cloves garlic', 'garlic', '4 cloves'],
    ['4 c. flour', 'flour', '8 cups'],
  ];
  for (const [line, name, amount] of rows) {
    assert.ok(scaleLine(line, 2).replace(/\s*\(14 oz\)/, '').includes(amount), `list: ${scaleLine(line, 2)} lacks ${amount}`);
    assert.equal(cooked(line, `Add the ${name}.`, 2), `Add ${amount} ${name}.`, line);
  }
});

test('an adjective between a number and its noun does not stop it changing; a number in words is left as written', () => {
  assert.equal(cooked('1-2 eggs', 'Add 1-2 beaten eggs.', 2), 'Add 2-4 beaten eggs.');
  assert.equal(cooked('2 eggs', 'Add 2 lightly beaten eggs.', 2), 'Add 4 lightly beaten eggs.');
  assert.equal(cooked('1 cup water', 'Add two tablespoons of warm water.', 2), 'Add two tablespoons of warm water.');
});

test('a lowercase c is cups only before a food, and never anywhere near heat or cold', () => {
  const kept = ['4 c', '27 c', 'Cool to 4 c.', 'Chill at 4 c', 'Proof at 27 c until doubled', 'Keep in the fridge at 4 c', 'Freezer: 4 c water', 'Water at 40 c, to proof', '120 c sugar syrup', 'Hold at 60 c for 1 hour', 'Set the oven to 90 c'];
  for (const words of kept) {
    assert.equal(scaleLine(words, 2), words);
    assert.equal(scaleStepText(words, 2, []), words);
  }
  assert.equal(scaleLine('2 c flour', 2), '4 cups flour');
  assert.equal(scaleStepText('Stir in 1 c. milk.', 2, []), 'Stir in 2 cups milk.');
});

test('a number too large to cook with is shown as written, never a crash', () => {
  const huge = `1${'0'.repeat(307)}`;
  for (const line of [`${huge} cups water`, `${huge} eggs`, '400,000 cups water', `${'9'.repeat(400)} g salt`]) {
    assert.equal(scaleLine(line, 2), line);
    assert.equal(scaleStepText(`Add ${line}.`, 2, []), `Add ${line}.`);
    assert.doesNotThrow(() => cooked(line, 'Add the water.', 2));
  }
  const reading = { version: 1 as const, ingredients: [{ id: 'w', line: 0, quantity: 1e307, unit: 'cup', name: 'water', notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'w', share: 1 }] }] };
  assert.doesNotThrow(() => cooked('water', 'Add the water.', 2, reading));
});

test('more spices and salty sauces say season to taste', () => {
  const names = ['ras el hanout', 'dried ginger', 'allspice', 'mace', 'saffron', 'cardamom', 'sumac', "za'atar", 'curry paste', 'harissa', 'chile', 'chilli', 'cayenne', 'paprika',
    'turmeric', 'cumin', 'coriander seed', 'fennel seed', 'fenugreek', 'asafoetida', 'MSG', 'kosher salt', 'sea salt', 'fish sauce', 'soy sauce'];
  for (const name of names) assert.equal(seasonNote(name, 3), 'season to taste', name);
});

test('a yield under half or over a thousand offers the presets', () => {
  for (const words of ['0.1 servings', '1/4', '1001']) assert.equal(servingsOf({ kind: 'written', yield: words }), null, words);
});

test('every demonstration recipe, written out, cooks with the amounts its list shows', () => {
  let compared = 0;
  for (const recipe of demoRecipes) {
    if (recipe.content.kind !== 'linked') continue;
    for (const { name, amount } of (recipe.content as Linked).ingredients) {
      if (!('us' in amount)) continue;
      const line = `${amount.us.value} ${amount.us.unit === 'each' ? '' : `${amount.us.unit} `}${name.toLowerCase()}`;
      for (const factor of [0.5, 2, 3, 9 / 4]) {
        const listed = scaleLine(line, factor);
        const [said] = cookStep({ ingredients: line, steps: '' }, { id: 'written-0', instruction: `Add the ${name.toLowerCase()}.` }, factor).pieces.filter(piece => piece.amount);
        assert.ok(said && listed.startsWith(said.amount!), `${recipe.title} x ${factor}: list "${listed}", cook "${said?.amount}"`);
        assert.doesNotMatch(listed, /NaN|Infinity|undefined/);
        compared++;
      }
    }
  }
  assert.ok(compared > 200, String(compared));
});

test('a dozen, a multiplied package and a size read the same in the list and in cook mode', () => {
  assert.equal(scaleLine('1 dozen eggs', 2), '2 dozen eggs');
  assert.equal(cooked('1 dozen eggs', 'Add the eggs.', 2), 'Add 2 dozen eggs.');
  assert.equal(scaleLine('2 x 400g tins tomatoes', 2), '4 x 400g tins tomatoes');
  assert.equal(cooked('2 x 400g tins tomatoes', 'Add the tomatoes.', 2), 'Add 4 tomatoes.');
  assert.equal(scaleLine('8 x 8 inch foil', 2), '8 x 8 inch foil');
  assert.doesNotMatch(cooked('2-inch piece ginger', 'Add the ginger.', 2), /gingers/);
});
