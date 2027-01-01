import assert from 'node:assert/strict';
import test from 'node:test';

import { fromStoredRecipe } from './recipe-display.js';
import { SAMPLE_ANSWER } from './recipe-reading/stand-in.js';
import { oneMeasure, lineWeight, noteEquivalent, noteRange, restated, scaleAmount, scaleLine, seasonNote, servingsOf, servingsText, sizeNote, noEighthCups, stepSeasonings, unchangedNote, withoutAmounts } from './scale.ts';
import { demoRecipes } from './recipe-demo-data.js';
import { namedIngredients, stepWithAmounts } from './step-amounts.js';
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
    // Less than the smallest spoon.
    [0.125, 'teaspoon', 0.5, 'a pinch of'],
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

test('other units and counted things are whole or halves, and quarters of a count below the recipe', () => {
  table([
    [2, '', 1.5, '3'],
    [1, '', 1.5, '1½'],
    [1, '', 1 / 3, '¼'],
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
    ['- 3 tbsp oil', 2, '- ¼ cup + 2 Tbsp oil'],
    ['1 9-inch pie crust', 2, '2 9-inch pie crusts'],
    ['1 egg plus 2 tablespoons milk', 2, '2 eggs plus ¼ cup milk'],
    ['2 tbsp flour, plus 2 tbsp for dusting', 2, '¼ cup flour, plus ¼ cup for dusting'],
    ['1 lb 4 oz flour', 2, '2 lb 8 oz flour'],
    ['1 lb. 4 oz. flour', 2, '2 lb 8 oz flour'],
    ['10-12 oz pasta', 2, '1 lb 4 oz–1 lb 8 oz pasta'],
    ['100 cups broth', 2, '200 cups broth'],
    ['1,000 g flour', 2, '2,000 g flour'],
    ['.5 tsp salt', 2, '1 tsp salt'],
    ['1,5 tsp salt', 2, '1 Tbsp salt'],
    ['2 pt. water', 2, '4 pints water'],
    ['2 qt. stock', 2, '4 quarts stock'],
    ['1⁄2 cup milk', 2, '1 cup milk'],
    ['1−2 cups milk', 2, '2-4 cups milk'],
    ['1 dozen eggs', 2, '2 dozen eggs'],
    ['2 x 400g tins tomatoes', 2, '4 x 400g tins tomatoes'],
    ['400 g tin tomatoes', 2, '800 g tin tomatoes'],
    ['2 c flour', 2, '4 cups flour'],
    ['2 c. butter, chilled', 2, '4 cups butter, chilled'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, `${line} x ${factor}`);
});

test('a line that does not open with an amount stays as it is, and so does every line at the original size', () => {
  const kept = ['a pinch of salt', 'Salt, to taste', 'For the dough:', '9-inch pie crust', '', 'Juice of 1 lemon', 'Salt: 1 teaspoon', '2. Preheat', '8 x 8 inch foil',
    '4 c', '27 c', '40 c water, to proof', '120 c sugar syrup', '4 c oven', '180 C', '180C fan', '350°F', '350 degrees', '20-25 mins', '1 1/2 hrs', '30 seconds'];
  for (const line of kept) for (const factor of [0.5, 2, 3]) assert.equal(scaleLine(line, factor), line, line);
  for (const line of ['1/2 cup sugar', '3 teaspoons oil', '1.3 cups milk']) assert.equal(scaleLine(line, 1), line);
});

test('a number too large to cook with is shown as written, never a crash', () => {
  const huge = `1${'0'.repeat(307)}`;
  for (const line of [`${huge} cups water`, `${huge} eggs`, '400,000 cups water', `${'9'.repeat(400)} g salt`]) assert.equal(scaleLine(line, 2), line);
  const reading = { version: 1 as const, ingredients: [{ id: 'w', line: 0, quantity: 1e307, unit: 'cup', name: 'water', notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'w', share: 1 }] }] };
  assert.doesNotThrow(() => scaledReading(reading, 2));
});

test('a reading keeps both ends of a range, and leaves every other note as written', () => {
  const reading = (quantity: number, unit: string, notes: string) => ({ version: 1 as const, ingredients: [{ id: 'a', line: 0, quantity, unit, name: 'stock', notes }], steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }] });
  const shown = (given: ReturnType<typeof reading>) => [scaledReading(given, 2).ingredients[0], scaledReading(given, 2).steps.get('written-0')![0]].map(row => [row.amount, row.notes]);
  assert.deepEqual(shown(reading(1, 'cup', '1–2 cups')), [['2–4 cups', null], ['2–4 cups', null]]);
  assert.deepEqual(shown(reading(10, 'oz', '10-12 oz')), [['1 lb 4 oz–1 lb 8 oz', null], ['1 lb 4 oz–1 lb 8 oz', null]]);
  assert.deepEqual(shown(reading(1, 'can', '14 oz can')), [['2 cans', '14 oz can'], ['2 cans', '14 oz can']]);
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

test('without a reading, a scaled step is the recipe\'s own words with no amounts put in', () => {
  const content = { ingredients: '2 eggs\n1 cup milk', steps: '' };
  const instruction = 'Whisk the eggs and milk for 2 minutes.';
  assert.deepEqual(cookStep(content, { id: 'written-0', instruction }, 3).pieces, [{ text: instruction }]);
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

test('a weight in a tin or a jar is the ingredient itself, and grows', () => {
  assert.equal(scaleLine('400 g tin tomatoes', 2), '800 g tin tomatoes');
  assert.equal(scaleLine('8 oz jar salsa', 2), '1 lb jar salsa');
});

test('a yield in dozens counts the things', () => {
  const made = (words: string) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(['Makes 2 dozen cookies', 'a dozen', 'Makes one dozen rolls', 'half a dozen', '2 1/2 dozen', '100 dozen'].map(made), [24, 12, 12, 6, 30, null]);
});

test('more spices and salty sauces say season to taste', () => {
  const names = ['ras el hanout', 'dried ginger', 'allspice', 'mace', 'saffron', 'cardamom', 'sumac', "za'atar", 'curry paste', 'harissa', 'chile', 'chilli', 'cayenne', 'paprika',
    'turmeric', 'cumin', 'coriander seed', 'fennel seed', 'fenugreek', 'asafoetida', 'MSG', 'kosher salt', 'sea salt', 'fish sauce', 'soy sauce'];
  for (const name of names) assert.equal(seasonNote(name, 3), 'season to taste', name);
});

test('a yield under half or over a thousand offers the presets', () => {
  for (const words of ['0.1 servings', '1/4', '1001']) assert.equal(servingsOf({ kind: 'written', yield: words }), null, words);
});

test('every demonstration recipe: the list and cook mode agree on every amount', () => {
  let compared = 0;
  for (const recipe of demoRecipes) for (const factor of [0.5, 2, 3, 9 / 4]) {
    const { content } = recipe;
    if (content.kind === 'written') {
      for (const line of content.ingredients!.toString().split('\n')) assert.doesNotMatch(scaleLine(line, factor), /NaN|Infinity/);
      continue;
    }
    const linked = content as Omit<Linked, 'steps'> & { steps: (Linked['steps'][number] & { instruction: string })[] };
    const shown = scaledLinked(linked, factor);
    assert.doesNotMatch(JSON.stringify(shown), /NaN|Infinity|undefined/, `${recipe.title} x ${factor}`);
    for (const { id, amount } of linked.ingredients) {
      if ('text' in amount) continue;
      const said = (share: number) => scaleAmount(amount.us.value * share, amount.us.unit, factor).text;
      assert.equal(shown.ingredients.find(row => row.ingredientId === id)!.amount, said(1), `${recipe.title} x ${factor}`);
      linked.steps.forEach((step, index) => {
        const portion = linked.steps[index].portions.find(one => one.ingredientId === id);
        if (!portion) return;
        assert.equal(shown.steps[index].ingredients.find(row => row.ingredientId === id)!.amount, said(portion.share), `${recipe.title} x ${factor}`);
        compared++;
      });
    }
    linked.steps.forEach((step, index) => {
      const amounts = shown.steps[index].ingredients.map(row => row.amount);
      for (const piece of stepWithAmounts(step.instruction, namedIngredients(shown.steps[index].ingredients)))
        if (piece.amount) assert.ok(amounts.includes(piece.amount), `${recipe.title} x ${factor}: cook mode says ${piece.amount}`);
    });
  }
  assert.ok(compared > 200, String(compared));
});

test('a range with its unit on both ends scales both ends', () => {
  assert.equal(scaleLine('1 cup to 2 cups stock', 2), '2 cups to 4 cups stock');
  assert.equal(scaleLine('1 lb - 2 lb beef', 2), '2 lb - 4 lb beef');
  assert.equal(scaleLine('1 cup (240 ml) to 2 cups (480 ml) stock', 2), '2 cups (480 ml) to 4 cups (960 ml) stock');
});

const one = (quantity: number, unit: string | null, notes: string, share = 1) => ({ version: 1 as const, ingredients: [{ id: 'a', line: 0, quantity, unit, name: 'stock', notes }], steps: [{ line: 0, uses: [{ ingredientId: 'a', share }] }] });
const shown = (reading: ReturnType<typeof one>) => [scaledReading(reading, 2).ingredients[0], scaledReading(reading, 2).steps.get('written-0')![0]].map(row => [row.amount, row.notes]);

test('a range saved as "range 1-2 cups" in a note replaces the single amount', () => {
  assert.deepEqual(shown(one(1, 'cup', 'range 1-2 cups, as needed')), [['2-4 cups', 'as needed'], ['2-4 cups', 'as needed']]);
  assert.deepEqual(shown(one(1, 'cup', 'range of 1 cup to 2 cups')), [['2 to 4 cups', null], ['2 to 4 cups', null]]);
});

test('the same amount said another way in a note grows with it, and a package size does not', () => {
  assert.deepEqual(shown(one(1.5, 'cup', '180 g')), [['3 cups', '360 g'], ['3 cups', '360 g']]);
  assert.deepEqual(shown(one(1.5, 'cup', '180 g, sifted', 0.5)), [['3 cups', '360 g, sifted'], ['1½ cups', '180 g, sifted']]);
  assert.equal(scaleLine('1 1/2 cups (180 g) flour', 2), '3 cups (360 g) flour');
  assert.deepEqual(shown(one(1, 'can', '14 oz'))[0], ['2 cans', '14 oz']);
  assert.equal(scaleLine('1 can (14 oz) tomatoes', 2), '2 cans (14 oz) tomatoes');
});

test('"C." before a food is a cup, and a temperature in C is still left alone', () => {
  assert.equal(scaleLine('1 C. flour', 2), '2 cups flour');
  assert.equal(scaleLine('1 C flour', 2), '2 cups flour');
  for (const line of ['180 C', '180C fan', '4 C', '1 cup water (40 C)']) assert.equal(scaleLine(line, 2).includes(line.match(/\(?\d+ ?C.*/)![0]), true, line);
});

test('only the counted thing is made plural, never the words after it', () => {
  const lines: [string, string][] = [
    ['2 large eggs lightly beaten', '4 large eggs lightly beaten'],
    ['1 egg lightly beaten', '2 eggs lightly beaten'],
    ['1 egg at room temperature', '2 eggs at room temperature'],
    ['1 onion finely chopped', '2 onions finely chopped'],
    ['1 large egg white stiffly beaten', '2 large egg whites stiffly beaten'],
    ['1 mashed banana', '2 mashed bananas'],
  ];
  for (const [line, listed] of lines) assert.equal(scaleLine(line, 2), listed);
});

test('a yield with a decimal comma is read as one', () => {
  assert.equal(servingsOf({ kind: 'written', yield: '1,5 servings' }), 1.5);
  assert.equal(servingsOf({ kind: 'written', yield: '1,000 cookies' }), 1000);
  assert.equal(scaleLine('1,5 onions', 2), '3 onions');
});

// JUL-506: "2 and 1/8" was read as "2", so nothing converted, scaled or kept its weight.
test('an amount written "2 and 1/8" reads, scales and converts like "2 1/8"', () => {
  const pairs = [
    ['2 and 1/8 cups all-purpose flour, spooned & leveled', '2 1/8 cups all-purpose flour, spooned & leveled'],
    ['2 and 1/8 cups (266g) all-purpose flour, spooned & leveled', '2 1/8 cups (266g) all-purpose flour, spooned & leveled'],
    ['1 and 1/2 cups granulated sugar', '1 1/2 cups granulated sugar'],
    ['2 and ⅛ cups flour', '2 ⅛ cups flour'],
    ['2 and 1/8 cups flour, plus 1 and 1/2 tbsp for dusting', '2 1/8 cups flour, plus 1 1/2 tbsp for dusting'],
  ];
  for (const [and, plain] of pairs) for (const factor of [0.5, 1, 2]) for (const system of ['written', 'metric', 'imperial'] as const) {
    // At the recipe's own size, written and Imperial show the recipe's words, and these differ.
    if (factor === 1 && system !== 'metric') continue;
    assert.equal(scaleLine(and, factor, system, true), scaleLine(plain, factor, system, true), `${and} x${factor} ${system}`);
  }
  assert.equal(scaleLine(pairs[0][0], 1, 'metric', true), 'about 265 g all-purpose flour, spooned & leveled');
  assert.equal(scaleLine(pairs[1][0], 1, 'metric', true), '266 g all-purpose flour, spooned & leveled');
  assert.equal(scaleLine(pairs[2][0], 1, 'metric', true), 'about 300 g granulated sugar');
  assert.equal(scaleLine('1 and 1/2 cups oil', 1, 'metric', true), '355 ml oil');
  // But no eighth of a cup: it reads as 2 tablespoons.
  assert.equal(scaleLine(pairs[0][0], 1, 'imperial'), '2 cups + 2 tablespoons all-purpose flour, spooned & leveled');
  assert.equal(scaleLine(pairs[1][0], 1, 'imperial'), '2 cups + 2 tablespoons (9½ oz) all-purpose flour, spooned & leveled');
  assert.equal(scaleLine('1 and 1/16 teaspoons salt', 2), scaleLine('1 1/16 teaspoons salt', 2));
  // Two fractions joined by "and" are two amounts, not one number.
  assert.equal(scaleLine('1/2 and 1/2 cups milk', 2), '1 and 1/2 cups milk');
});

test('a reading of an amount written "2 and 1/8" says its grams in the list and in cook mode', () => {
  for (const [weight, said] of [['', ['about 135 g', 'about 265 g', 'about 530 g']], [' (266g)', ['133 g', '266 g', '532 g']]] as const) {
    const ingredients = `2 and 1/8 cups${weight} all-purpose flour, spooned & leveled`;
    const reading = { version: 1 as const,
      ingredients: [{ id: 'a', line: 0, quantity: 2.125, unit: 'cup', name: 'all-purpose flour', notes: 'spooned & leveled' }],
      steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }] };
    const instruction = 'Whisk the all-purpose flour.';
    for (const [i, factor] of [0.5, 1, 2].entries()) {
      assert.equal(scaledReading(reading, factor, 'metric', ingredients).ingredients[0].amount, said[i]);
      const { pieces, rows } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor, 'metric');
      assert.deepEqual([pieces.find(piece => piece.amount)?.amount, rows![0].amount], [said[i], said[i]]);
    }
  }
});

// JUL-506: five lines of the household's own recipes, as the recipes write them, with their readings.
test('real recipe lines keep their own weight, and say no eighth of a cup', () => {
  // line, reading quantity, unit, name, notes; then as written and in grams at half, original and double.
  const real = [
    ['2 cups + 2 Tablespoons (266g) all-purpose flour (spooned & leveled)', 2.125, 'cup', 'all-purpose flour', 'spooned & leveled',
      ['1 cup + 1 tablespoon', '2 cups + 2 tablespoons', '4¼ cups'], ['133 g', '266 g', '532 g']],
    ['3/4 cup (180g/ml) ice water, plus more as needed', 0.75, 'cup', 'ice water', 'plus more as needed',
      ['¼ cup + 2 tablespoons', '¾ cup', '1½ cups'], ['90 g', '180 g', '360 g']],
    ['2 Tablespoons (30g/ml) fresh lemon juice', 2, 'tablespoon', 'lemon juice', 'fresh',
      ['1 tablespoon', '2 tablespoons', '¼ cup'], ['15 g', '30 g', '60 g']],
    ['1/2 cup (120g/ml) buttermilk, cold', 0.5, 'cup', 'buttermilk', 'cold',
      ['¼ cup', '½ cup', '1 cup'], ['60 g', '120 g', '240 g']],
    ['1/3 cup (80g/ml) heavy cream*, at room temperature', 0.333, 'cup', 'heavy cream', 'at room temperature',
      ['2½ tablespoons + ½ teaspoon', '⅓ cup', '⅔ cup'], ['40 g', '80 g', '160 g']],
  ] as const;
  for (const [ingredients, quantity, unit, name, notes, asWritten, grams] of real) {
    const reading = { version: 1 as const,
      ingredients: [{ id: 'a', line: 0, quantity, unit, name, notes }],
      steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }] };
    const instruction = `Add the ${name}.`;
    for (const [i, factor] of [0.5, 1, 2].entries()) for (const system of ['written', 'imperial', 'metric'] as const) {
      const said = system === 'metric' ? grams[i] : asWritten[i];
      const { pieces, rows } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor, system);
      assert.deepEqual([scaledReading(reading, factor, system, ingredients).ingredients[0].amount, pieces.find(piece => piece.amount)?.amount, rows![0].amount],
        [said, said, said], `${ingredients} x${factor} ${system}`);
    }
    // The line itself, as a recipe with no reading shows it.
    assert.ok(scaleLine(ingredients, 1, 'metric', true).startsWith(`${grams[1]} `), ingredients);
  }
  // Without its weight the flour line is estimated from all of it, not from its 2 cups alone.
  const bare = '2 cups + 2 Tablespoons all-purpose flour (spooned & leveled)';
  const reading = { version: 1 as const, ingredients: [{ id: 'a', line: 0, quantity: 2.125, unit: 'cup', name: 'all-purpose flour', notes: null }], steps: [] };
  assert.equal(scaledReading(reading, 1, 'metric', bare).ingredients[0].amount, 'about 265 g');
});

// The JUL-515 audit: doubling "2 c plus 2 tbsp flour" left the line as written.
test('a mixed amount that starts with a bare c is scaled as cups, in every system', () => {
  for (const line of ['2 c plus 2 tbsp flour', '2 c. plus 2 tbsp. flour', '2 c + 2 tbsp flour', '2 c and 2 tbsp flour']) {
    assert.equal(scaleLine(line, 2, 'written'), '4¼ cups flour', line);
    assert.equal(scaleLine(line, 2, 'imperial'), '4¼ cups flour', line);
    assert.equal(scaleLine(line, 2, 'metric'), '1,006 ml flour', line);
    assert.equal(scaleLine(line, 2, 'metric', true), 'about 530 g flour', line);
    assert.equal(scaleLine(line, 1, 'metric'), '503 ml flour', line);
  }
  // Still possibly Celsius, so left as written.
  for (const line of ['200 c plus 2 tbsp water', 'Heat to 90 c plus 2 tbsp water', '2 c plus 2 eggs']) assert.equal(scaleLine(line, 2, 'metric'), line);
});

// Below: faults the mutation audit (JUL-515) found no test for.

test('one of a measure is said in the singular, and a short unit may end with a full stop', () => {
  table([
    [0.5, 'pint', 2, '1 pint'], [1, 'pint', 0.5, '½ pint'], [0.5, 'quart', 2, '1 quart'],
    [2, 'ounce', 0.5, '1 ounce'], [1, 'ounce', 2, '2 ounces'], [1, 'pound', 1, '1 pound'],
    [1 / 3, 'cup', 2, '⅔ cup'], [0, 'cup', 2, '0 cups'], [1, 'tsp.', 2, '2 tsp'], [2, 'tbsp.', 2, '¼ cup'],
  ]);
  assert.equal(scaleAmount(0, 'cup', 2, 'metric').text, '0 ml');
});

test('the nearest amount there is, the larger of two equally near, the largest measure first', () => {
  table([
    [5.5, 'teaspoon', 3, '⅓ cup + ½ teaspoon'],
    [33, 'tablespoon', 0.5, '1 cup + ½ tablespoon'],
    [49, 'teaspoon', 1, '1 cup + 1 teaspoon'],
    [5.9, 'teaspoon', 1, '2 tablespoons'],
    [4.375, 'teaspoon', 1, '1½ tablespoons'],
    [1, 'qt', 2, '2 quarts'], [1, 'pt', 2, '2 pints'], [1, 'oz', 2, '2 oz'],
    [0.5, 'pt', 2, '1 pint'], [0.5, 'qt', 2, '1 quart'], [2, 'oz', 0.5, '1 oz'],
  ]);
});

test('each way of writing a fraction is read', () => {
  const lines: [string, number, string][] = [
    ['¼ cup milk', 2, '½ cup milk'], ['¾ cup milk', 2, '1½ cups milk'], ['⅔ cup milk', 2, '1⅓ cups milk'],
    ['⅛ tsp salt', 4, '½ tsp salt'], ['⅜ cup milk', 2, '¾ cup milk'], ['⅝ cup milk', 2, '1¼ cups milk'],
    ['⅞ cup milk', 2, '1¾ cups milk'], ['⅚ cup milk', 6, '5 cups milk'], ['⅕ cup milk', 5, '1 cup milk'],
    ['⅖ cup milk', 5, '2 cups milk'], ['⅗ cup milk', 5, '3 cups milk'], ['⅘ cup milk', 5, '4 cups milk'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, line);
});

test('the ways a web page writes an amount are read', () => {
  const lines: [string, number, string][] = [
    ['1-1/2 cups milk', 2, '3 cups milk'], ['10-1/2 oz pasta', 2, '1 lb 5 oz pasta'], ['1/4-1/2 tsp salt', 2, '½-1 tsp salt'],
    ['12 and 1/2 oz pasta', 2, '1 lb 9 oz pasta'], ['2  and  1/2 cups flour', 2, '5 cups flour'], ['1 − 2 cups milk', 2, '2 - 4 cups milk'],
    ['1,25 cups milk', 2, '2½ cups milk'], ['12,5 g yeast', 2, '25 g yeast'], ['2-1 cups stock', 2, '2-4 cups stock'],
    ['2 x 400 g tins tomatoes', 2, '4 x 400 g tins tomatoes'], ['1 cup (240 mL) milk', 2, '2 cups (480 mL) milk'],
    ['1 Cup TO 2 Cups stock', 2, '2 cups TO 4 cups stock'], ['2 C Flour', 2, '4 cups Flour'], ['2 c all-purpose flour', 2, '4 cups all-purpose flour'],
    ['1 cup.', 2, '2 cups.'], ['2 cups', 2, '4 cups'], ['2 tbsp. sugar', 2, '¼ cup sugar'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, line);
});

test('a range whose ends are different measures says both', () => {
  assert.equal(scaleLine('1-3 tsp salt', 1.5), '1½ tsp–1½ Tbsp salt');
  assert.equal(scaleLine('½-1 cup milk', 2), '1-2 cups milk');
  assert.equal(scaleLine('1-2 cloves garlic', 2), '2-4 cloves garlic');
});

test('two measures of one ingredient are added only when they are one amount', () => {
  const lines: [string, number, string][] = [
    ['1 quart plus 1 cup stock', 2, '10 cups stock'], ['1 quart 1 cup stock', 0.5, '2½ cups stock'], ['1 pint plus 2 tbsp milk', 2, '4¼ cups milk'],
    ['1 tablespoon plus 1 teaspoon oil', 3, '¼ cup oil'], ['1 pound 4 ounces beef', 2, '2 lb 8 oz beef'],
    ['1 tsp + 1 cup water', 2, '2 tsp + 2 cups water'], ['1 lb plus 1 cup stock', 2, '2 lb plus 2 cups stock'], ['1-2 cups plus 2 tbsp flour', 2, '2-4 cups plus ¼ cup flour'],
    ['1 cup plus 50 ml milk', 2, '2 cups plus 100 ml milk'], ['1 lb plus 2 tsp oil', 2, '2 lb plus 1 Tbsp + 1 tsp oil'], ['1 cup plus 1 cup milk', 2, '2 cups plus 2 cups milk'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, line);
  assert.equal(scaleLine('1 tbsp plus 1 tsp oil', 1, 'metric'), '20 ml oil');
  assert.equal(scaleLine('1 pound 4 ounces beef', 1, 'metric'), '567 g beef');
  assert.equal(scaleLine('1 lb plus 1 cup (240 ml) stock', 1, 'metric'), '454 g plus 240 ml stock');
});

test('a line that talks of heat, or a time, or only part of a name, is left exactly as written', () => {
  const kept = ['40 c water, heated', '40 c water, preheated', '100 c sugar', '9 - inch pie crust', 'Juice of 1⁄2 lemon',
    '2 days ahead', '1 day ahead', '10 minutes', '1 min per side', '1 sec', '3 secs', '2 hours', '1 hour', '2 hr', '2 h', '350 F', '200 degrees', '1 degree',
    '1 second', '1 minute', '2 days', '3 mins', '350 F, fan'];
  for (const line of kept) assert.equal(scaleLine(line, 2), line, line);
});

test('the counted word agrees with the new number, whatever the word looks like', () => {
  const lines: [string, number, string][] = [
    ['1 Clove garlic, crushed', 2, '2 cloves garlic, crushed'], ['2 bunches parsley', 0.5, '1 bunch parsley'],
    ['2 cherries, pitted', 0.5, '1 cherry, pitted'], ['2 sausages', 0.5, '1 sausage'],
    ['1 large lemon', 2, '2 large lemons'], ['1 salmon fillet', 2, '2 salmon fillets'], ['1 yellow onion', 2, '2 yellow onions'],
    ['1 (3 pound) chicken', 2, '2 (3 pound) chickens'], ['1 12-inch pizza crust', 2, '2 12-inch pizza crusts'],
  ];
  for (const [line, factor, shown] of lines) assert.equal(scaleLine(line, factor), shown, line);
});

test('an amount given twice is said once, in the units chosen', () => {
  const metric: [string, string][] = [
    ['1 cup (240 ml / 8 oz) milk', '240 ml milk'], ['1 cup (8 oz) cream cheese', '227 g cream cheese'],
    ['2 tbsp (1 oz) butter', '28 g butter'], ['2 tsp (1/3 oz) yeast', '9 g yeast'],
    ['1 cup (2 sticks / 8 oz) butter', '227 g butter'], ['1 cup (2 sticks) butter', '237 ml (2 sticks) butter'],
    ['250 ml (250 g) yogurt', '250 g yogurt'], ['1/4 cup (4 tbsp / 2 oz) butter', '57 g butter'], ['2 cups (500-600 g) berries', '500-600 g berries'], ['1 Cup (120 G) flour', '120 g flour'],
  ];
  for (const [line, shown] of metric) assert.equal(scaleLine(line, 1, 'metric'), shown, line);
  assert.equal(scaleLine('250 ml (1 cup) milk', 1, 'imperial'), '1 cup milk');
  assert.equal(scaleLine('250-500 ml (1-2 cups) stock', 1, 'imperial'), '1-2 cups stock');
  assert.equal(noteEquivalent('8 oz', 'cup', 1, 'metric'), '227 g');
  assert.equal(scaleLine('- 2 eggs (14 oz)', 1, 'metric'), '- 2 eggs (397 g)');
});

test('cups and spoons of a sure ingredient are said as an estimated weight', () => {
  const lines: [string, string][] = [
    ['1 cup (240 ml) flour', 'about 125 g flour'], ['1 teaspoon flour', 'about 2.5 g flour'],
    ['1 cup milk plus 2 tablespoons flour', 'about 245 g milk plus about 16 g flour'],
    ['1 cup or 2 cups flour', 'about 125 g or about 250 g flour'],
  ];
  for (const [line, shown] of lines) assert.equal(scaleLine(line, 1, 'metric', true), shown, line);
  assert.deepEqual(lineWeight('1 cup (120 g) flour', 1), { said: '120 g', ml: [236.5882365], given: true });
});

test('a note that only repeats amounts is dropped, and the rest of a note stays', () => {
  assert.equal(withoutAmounts('240 ml, softened'), 'softened');
  assert.equal(withoutAmounts('softened, 2 tbsp, chopped'), 'softened, chopped');
  for (const note of ['(about 8 oz)', 'or 2 tbsp', '240 ml / 120 g']) assert.equal(withoutAmounts(note), null, note);
  for (const note of ['sifted, 240 ml', '240 ml; sifted']) assert.deepEqual(restated(note, 1, 'cup', 'metric'), { quantity: 240, unit: 'ml', notes: 'sifted' }, note);
  assert.deepEqual(restated('sifted, 240 ml, packed', 1, 'cup', 'metric'), { quantity: 240, unit: 'ml', notes: 'sifted, packed' });
  assert.deepEqual(restated('120 g, 240 ml, sifted', 1, 'cup', 'metric'), { quantity: 120, unit: 'g', notes: 'sifted' });
});

test("a note's amount grows with the recipe, and the size of a container does not", () => {
  assert.equal(noteEquivalent('180 g', 'cup', 2), '360 g');
  assert.equal(noteEquivalent('180 g', null, 2), '180 g');
  for (const container of ['can', 'cans', 'tin', 'tins', 'package', 'packages', 'packet', 'packets', 'jar', 'jars', 'bottle', 'bottles'])
    assert.equal(noteEquivalent('14 oz', container, 2), '14 oz', container);
  assert.equal(sizeNote('14 oz', 'metric'), '397 g');
  assert.equal(sizeNote('14 oz', 'written'), '14 oz');
});

test("a range in a note is used only when it is this ingredient's own amount", () => {
  assert.deepEqual(noteRange('1-2 cups, packed', 1, 'cup', 2), { amount: '2-4 cups', rest: 'packed' });
  assert.deepEqual(noteRange('1-2 Cups', 1, 'cup', 2), { amount: '2-4 cups', rest: null });
  assert.deepEqual(noteRange('1-2', 1, 'cup', 2), { amount: '2-4 cups', rest: null });
  assert.deepEqual(noteRange('1-2 cans', 1, 'can', 2), { amount: '2-4 cans', rest: null });
  assert.deepEqual(noteRange('1-2 cups', 1, 'cup', 1, 'metric'), { amount: '237-473 ml', rest: null });
  for (const [note, quantity, unit, factor] of [['1-2 tbsp', 1, 'cup', 2], ['1-2 cups', 3, 'cup', 2], ['1-2 cups', 1, null, 2], ['1-2 cups', 1, 'cup', 1]] as const)
    assert.equal(noteRange(note, quantity, unit, factor), null, `${note} ${quantity} ${unit} x${factor}`);
});

test('a number of servings that is no kitchen fraction is shown with two decimals', () => {
  assert.deepEqual([2.4, 7 / 3, 2.4444].map(servingsText), ['2.4', '2⅓', '2.44']);
  assert.deepEqual(['Makes 1/2 loaf', '2 Dozen', 'Makes HALF A Dozen'].map(words => servingsOf({ kind: 'written', yield: words })), [0.5, 24, 6]);
});

test('a step names the seasonings that were more than doubled', () => {
  const ingredients = '1 tsp salt\n2 cups flour\n1 tsp Cinnamon\n1 tsp cumin';
  assert.deepEqual(stepSeasonings(ingredients, 'Whisk the flour, salt and cinnamon. Add unsalted butter.', 3), ['salt', 'cinnamon']);
  assert.deepEqual(stepSeasonings('1 tsp salt', 'Add salt.', 2), []);
  assert.deepEqual(stepSeasonings('1 tsp salt', 'Salt the water.', 3), ['salt']);
});

test('each way of naming a pan, a heat or a time is noticed, and pan juices are no pan', () => {
  const said: [string, string][] = [
    ['Simmer in a 2-quart saucepan.', 'Pan size'], ['Use a 9x13 dish.', 'Pan size'], ['Use a loaf tin.', 'Pan size'], ['Bake in an 8-cup bundt pan.', 'Pan size'], ['A 23 cm tin.', 'Pan size'],
    ['Bake at 180C.', 'Oven temperature'], ['Preheat to 200 C.', 'Oven temperature'], ['Gas mark 4.', 'Oven temperature'], ['Heat to 350 F.', 'Oven temperature'],
    ['Simmer an hour.', 'Cooking time'], ['Wait a minute.', 'Cooking time'], ['Rest half an hour.', 'Cooking time'], ['Chill overnight.', 'Cooking time'],
    ['Cook 2 hrs.', 'Cooking time'], ['Whisk 30 secs.', 'Cooking time'], ['Rest 2 h.', 'Cooking time'], ['A 5-minute rest.', 'Cooking time'],
    ['Wait 1 second.', 'Cooking time'], ['Wait 1 sec.', 'Cooking time'], ['Cook 1 min.', 'Cooking time'], ['Cook 1 hour.', 'Cooking time'], ['Use a 2-quart heavy-bottomed pot.', 'Pan size'],
  ];
  for (const [words, named] of said) assert.equal(unchangedNote(words, 2), `${named} was not changed.`, words);
  for (const words of ['Pour in 2 cups pan juices.', 'Add 2 c flour.']) assert.equal(unchangedNote(words, 2), null, words);
});

test('a unit written in capitals is the same unit, and every amount in the words is read', () => {
  assert.equal(withoutAmounts('240 mL, softened'), 'softened');
  assert.equal(noteEquivalent('240 mL', 'cup', 2), '480 mL');
  assert.equal(sizeNote('one (14 OZ) and one (6 oz)', 'metric'), 'one (397 g) and one (170 g)');
  assert.equal(scaleLine('1 cup TO 2 cups flour', 1, 'metric', true), 'about 125–250 g flour');
  assert.equal(noEighthCups('1/8 Cup oil and 3/8 cup milk'), '2 tablespoons oil and ¼ cup + 2 tablespoons milk');
});

test('a second figure after a slash is the same amount: one is said where a system is chosen', () => {
  const note = 'hot, 1.2 litres/2 pints (made with 2 stock cubes)';
  assert.deepEqual(restated(note, 1.2, 'l', 'metric'), { quantity: 1.2, unit: 'l', notes: 'hot (made with 2 stock cubes)' });
  assert.deepEqual(restated(note, 1.2, 'l', 'imperial'), { quantity: 2, unit: 'pints', notes: 'hot (made with 2 stock cubes)' });
  assert.deepEqual(restated(note, 1.2, 'l', 'written'), { quantity: 1.2, unit: 'l', notes: note });
  assert.deepEqual(restated('900g/2lb 4oz', 900, 'g', 'imperial'), { quantity: 2.25, unit: 'lb', notes: null });
  // A slash that says something else is left alone.
  for (const other of ['1/2 cup reserved', 'salt/pepper', 'and/or parsley', '120 g/ml']) {
    assert.deepEqual(restated(other, 1, 'cup', 'metric'), { quantity: 1, unit: 'cup', notes: other }, other);
  }
});

test('a range said again after a slash leaves no slash, and is said once where a system is chosen', () => {
  const note = '1-1.25kg/2lb 4oz-2lb 12oz';
  for (const factor of [1, 2]) {
    assert.equal(noteRange(note, 1, 'kg', factor, 'written', false, true)?.rest, '2lb 4oz-2lb 12oz');
    assert.equal(noteRange(note, 1, 'kg', factor, 'metric', false, true)?.rest, null);
    assert.equal(noteRange(note, 1, 'kg', factor, 'imperial', false, true)?.rest, null);
  }
  assert.equal(noteRange(note, 1, 'kg', 1, 'written', false, true)?.amount, '1-1¼ kg');
});

test('a slashed pair that is not about the ingredient’s amount stays in the note', () => {
  const note = '100g/3.5oz (for dusting)';
  for (const system of ['written', 'metric', 'imperial'] as const) {
    assert.deepEqual(restated(note, 500, 'g', system), { quantity: 500, unit: 'g', notes: note }, system);
  }
  // Near enough is the same amount, and a pair of another kind has nothing to be held against.
  assert.deepEqual(restated('450g/1lb', 500, 'g', 'imperial'), { quantity: 1, unit: 'lb', notes: null });
  assert.deepEqual(restated('13¼ oz/375 g', 2, 'cup', 'metric'), { quantity: 375, unit: 'g', notes: null });
});

// JUL-530: an amount in a note follows the servings, on the page and in each cook mode step.
const noted = (quantity: number, unit: string | null, name: string, notes: string, share = 1) =>
  ({ version: 1 as const, ingredients: [{ id: 'a', line: 0, quantity, unit, name, notes }], steps: [{ line: 0, uses: [{ ingredientId: 'a', share }] }] });
const both = (reading: ReturnType<typeof noted>, factor: number) =>
  [scaledReading(reading, factor).ingredients[0], scaledReading(reading, factor).steps.get('written-0')![0]].map(row => `${row.amount} | ${row.notes}`);

test('a note that divides the ingredient tells the whole story at every size and in every step', () => {
  const note = '2 finely grated to get 1 tbsp zest, then juiced to get 2 tbsp; 1 cut into wedges';
  const doubled = '4 finely grated to get 2 Tbsp zest, then juiced to get ¼ cup; 2 cut into wedges';
  const halved = '1 finely grated to get 1½ tsp zest, then juiced to get 1 Tbsp; ½ cut into wedges';
  const tripled = '6 finely grated to get 3 Tbsp zest, then juiced to get ¼ cup + 2 Tbsp; 3 cut into wedges';
  for (const [factor, whole, said] of [[0.5, '1½', halved], [2, '6', doubled], [3, '9', tripled]] as const) {
    assert.equal(both(noted(3, null, 'lime', note), factor)[0], `${whole} | ${said}`);
    for (const share of [2 / 3, 1 / 2, 1 / 3]) assert.equal(both(noted(3, null, 'lime', note, share), factor)[1].split(' | ')[1], said, `${share} x ${factor}`);
  }
  assert.equal(both(noted(3, null, 'lime', note, 2 / 3), 2)[1], `4 | ${doubled}`);
  assert.equal(scaleLine(`3 limes, ${note}`, 2), `6 limes, ${doubled}`);
});

test('both sides of a choice of counts follow the servings', () => {
  for (const [factor, said] of [[0.5, 'either 1 large or 3 small'], [2, 'either 4 large or 12 small'], [3, 'either 6 large or 18 small']] as const) {
    assert.ok(both(noted(13, 'oz', 'plums', 'either 2 large or 6 small'), factor).every(shown => shown.endsWith(said)), `${factor}`);
    assert.ok(scaleLine('13 oz plums (either 2 large or 6 small)', factor).endsWith(`(${said})`));
  }
});

test('a count in a note is grown where the note says what is done with it or what it is', () => {
  const doubled: [number, string | null, string, string, string][] = [
    [2, null, 'lemon', '1 juiced and 1 cut into wedges for serving', '2 juiced and 2 cut into wedges for serving'],
    [2, null, 'lime', 'one for juice and one cut into wedges', 'two for juice and two cut into wedges'],
    [4, null, 'corn', 'kernels cut off 3, 1 cob reserved', 'kernels cut off 6, 2 cobs reserved'],
    [11, 'clove', 'garlic', '10 left whole and 1 minced', '20 left whole and 2 minced'],
    [5, 'clove', 'garlic', '4 thinly sliced, 1 crushed', '8 thinly sliced, 2 crushed'],
    [5, 'oz', 'bacon', '3 slices cut into 1/4-inch pieces', '6 slices cut into 1/4-inch pieces'],
    [1, 'cup', 'onion', 'diced (1 large)', 'diced (2 large)'],
    [1, 'tablespoon', 'scallion', 'sliced (1 small scallion)', 'sliced (2 small scallions)'],
    [2, 'oz', 'greens', '2 big handfuls', '4 big handfuls'],
    [800, 'g', 'coconut milk', 'two standard cans', 'four standard cans'],
    [1, 'l', 'stock', 'using 1 stock cube', 'using 2 stock cubes'],
    [1, null, 'crispy tofu', 'one batch, see below', 'two batches, see below'],
    [3, null, 'vanilla ice cream', 'three scoops', 'six scoops'],
    [1, 'tablespoon', 'lime juice', 'plus zest of one lime', 'plus zest of two limes'],
    [4, null, 'crusty roll', 'or enough bread to serve 4', 'or enough bread to serve 8'],
    [1, 'can', 'tomatoes', 'or use 1 cup fresh', 'or use 2 cups fresh'],
    [2, 'tablespoon', 'miso', 'whisked into 1 cup water', 'whisked into 2 cups water'],
  ];
  for (const [quantity, unit, name, note, said] of doubled) assert.equal(both(noted(quantity, unit, name, note), 2)[0].split(' | ')[1], said, note);
});

test('a total, a yield and an amount that repeats the row follow the servings', () => {
  const doubled: [number, string | null, string, string, string][] = [
    [2, 'can', 'chickpeas', '15 oz each, drained (17 oz total)', '15 oz each, drained (2 lb 2 oz total)'],
    [1, 'can', 'tomatoes', 'or 5 plum tomatoes (about 1 pound; 450 g total)', 'or 10 plum tomatoes (about 2 pounds; 900 g total)'],
    [2, null, 'spinach', '10-ounce packages (567 g) or 16-ounce bags (907 g)', '10-ounce packages (1,134 g) or 16-ounce bags (1,814 g)'],
    [1, 'jar', 'tomato', 'chopped (about 1 packed cup)', 'chopped (about 2 packed cups)'],
    [1, 'tablespoon', 'seeds', '1 tablespoon each anise and coriander', '2 tablespoons each anise and coriander'],
    [2, null, 'chicken breast', 'about 6 oz rotisserie chicken will work', 'about 12 oz rotisserie chicken will work'],
  ];
  for (const [quantity, unit, name, note, said] of doubled) assert.equal(both(noted(quantity, unit, name, note), 2)[0].split(' | ')[1], said, note);
});

test('sizes, temperatures, per-piece amounts and pieces cut from one keep their number', () => {
  const kept: [number, string | null, string, string][] = [
    [2, null, 'salmon fillet', '6 ounces each'],
    [2, 'can', 'tomatoes', '14-ounce cans'],
    [2, null, 'potato', 'cut into 1/4-inch pieces'],
    [2, 'cup', 'water', 'warm (110°F)'],
    [1, null, 'onion', 'cut into 4 wedges'],
    [2, null, 'lettuce', 'each head cut into 6 wedges'],
    [2, null, 'egg', 'size 7'],
    [2, 'pound', 'eggplant', 'see Note 1'],
    [2, 'cup', 'flour', 'can be a 50/50 mix'],
    [1, 'cup', 'sugar', '1 tablespoon each for two toppings'],
  ];
  for (const [quantity, unit, name, note] of kept) assert.equal(both(noted(quantity, unit, name, note), 2)[0].split(' | ')[1], note, note);
  assert.equal(scaleLine('1 oz feta, cut into 5 (about 1- x 1/4- x 1/4-inch) sticks', 2), '2 oz feta, cut into 10 (about 1- x 1/4- x 1/4-inch) sticks');
  assert.match(both(noted(800, 'g', 'beans', 'two standard cans'), 0.5)[0], /\| one standard can$/);
  // A tin's share is said at the recipe's own size as it was.
  assert.equal(scaledReading(noted(150, 'g', 'beans', 'one tin, drained', 0.5), 1, 'metric').steps.get('written-0')![0].notes, '½ tin, drained');
  // Eggs stay whole, and nothing changes at the recipe's own size.
  assert.equal(both(noted(3, null, 'egg', '2 for the top'), 0.5)[0], '2 | 1 for the top');
  const split = noted(3, null, 'lime', '2 grated to get 1 tbsp zest; 1 cut into wedges', 1 / 3);
  for (const system of ['written', 'metric', 'imperial'] as const) assert.match(scaledReading(split, 1, system).steps.get('written-0')![0].notes!, /^2 grated to get .*; 1 cut into wedges$/);
});

test('in another unit at the recipe’s own size, a package weight is as it was before', () => {
  const reading = noted(2, null, 'spinach', '10-ounce packages (567 g) or 16-ounce bags (907 g)', 0.5);
  assert.match(scaledReading(reading, 1, 'metric').steps.get('written-0')![0].notes!, /packages \(567 g\)/);
});

test('in a step, what repeats the row’s own amount follows the share and only the division is whole', () => {
  const note = '(1 lb/450g): 2 roughly chopped, 4 sliced into 1/2-inch rounds';
  const [page, step] = both(noted(6, null, 'onion', note, 1 / 3), 2);
  assert.equal(page, '12 | (2 lb/900g): 4 roughly chopped, 8 sliced into 1/2-inch rounds');
  assert.equal(step, '4 | (10½ oz/300g): 4 roughly chopped, 8 sliced into 1/2-inch rounds');
});

test('at the recipe’s own size a step says an added amount as written, in every unit', () => {
  const reading = noted(3, 'tablespoon', 'tahini', 'plus about 1/4 cup/60g', 1 / 3);
  for (const system of ['written', 'metric', 'imperial'] as const) assert.match(scaledReading(reading, 1, system).steps.get('written-0')![0].notes!, /^plus about 1\/4 cup/, system);
});

test('a count after what to do with it follows the servings, and what comes of it is said whole', () => {
  const cases: [number, string, string, string][] = [
    [3, 'lime', 'squeeze 2 to get 4 tbsp/60ml juice and cut 1 into wedges', 'squeeze 4 to get ½ cup/120ml juice and cut 2 into wedges'],
    [2, 'lime', 'juice 1 to get 1½ tbsp, cut 1 into 6 wedges', 'juice 2 to get 3 Tbsp, cut 2 into 6 wedges'],
    [2, 'lime', 'zest one, juice one', 'zest two, juice two'],
    [8, 'clove garlic', '2 crushed, 6 very thinly sliced lengthwise', '4 crushed, 12 very thinly sliced lengthwise'],
    [2, 'head garlic', '1 cut in half, 8 cloves from the second head roughly chopped', '2 cut in half, 16 cloves from the second head roughly chopped'],
  ];
  for (const [quantity, name, note, said] of cases) {
    for (const share of [1, 1 / 2]) assert.equal(both(noted(quantity, null, name, note, share), 2)[1].split(' | ')[1], said, `${note} at ${share}`);
    assert.ok(scaleLine(`${quantity} ${name}s, ${note}`, 2).endsWith(said), scaleLine(`${quantity} ${name}s, ${note}`, 2));
  }
});

test('a count left, kept or used follows the servings, and a time or a length does not', () => {
  const cases: [string, string][] = [
    ['leave 1 whole, and juice 1 to get 2 tbsp', 'leave 2 whole, and juice 2 to get ¼ cup'],
    ['keep 1 for serving', 'keep 2 for serving'],
    ['reserve one, and use 1 for the sauce', 'reserve two, and use 2 for the sauce'],
    ['set aside 1 to garnish', 'set aside 2 to garnish'],
    ['keep 2 weeks in the fridge', 'keep 2 weeks in the fridge'],
    ['leave 1 inch of stem', 'leave 1 inch of stem'],
    ['use within 3 days', 'use within 3 days'],
  ];
  for (const [note, said] of cases) {
    for (const share of [1, 1 / 2]) assert.equal(both(noted(2, null, 'lime', note, share), 2)[1].split(' | ')[1], said, `${note} at ${share}`);
    assert.ok(scaleLine(`2 limes, ${note}`, 2).endsWith(said), scaleLine(`2 limes, ${note}`, 2));
  }
});

test('a counted piece or log grows and keeps its size, and two shares of a measure both grow', () => {
  const cases: [number, string | null, string, string, string][] = [
    [1, null, 'ginger', 'one 3-inch piece, peeled', 'two 3-inch pieces, peeled'],
    [4, 'teaspoon', 'ginger', 'minced (about one 3-inch piece)', 'minced (about two 3-inch pieces)'],
    [1, null, 'goat cheese', 'one 10 1/2-ounce log', 'two 10 1/2-ounce logs'],
    [1.25, 'cup', 'hazelnut', 'divided into 1 cup and 1/4 cup', 'divided into 2 cups and ½ cup'],
  ];
  for (const [quantity, unit, name, note, said] of cases) assert.equal(both(noted(quantity, unit, name, note), 2)[0].split(' | ')[1], said, note);
});

test('a division by measure is said whole in a step, and as written at the recipe’s own size', () => {
  const reading = noted(1.25, 'cup', 'hazelnut', 'divided into 1 cup and 1/4 cup', 2 / 5);
  assert.equal(both(reading, 2)[1].split(' | ')[1], 'divided into 2 cups and ½ cup');
  for (const system of ['written', 'metric', 'imperial'] as const) assert.equal(scaledReading(reading, 1, system).steps.get('written-0')![0].notes, 'divided into 1 cup and 1/4 cup', system);
});

test('a line with a colon gets no s on a number', () => {
  assert.equal(scaleLine('10 garlic cloves: 4 peeled and left whole', 2), '20 garlic cloves: 8 peeled and left whole');
  assert.equal(scaleLine('6 limes: 2 finely grated', 2), '12 limes: 4 finely grated');
});

test('counts that sum to the line count, labels, per-unit rates, divisions and real cookbook shapes', () => {
  // Sum-tells + unified spoken numbers (no verb list needed).
  assert.equal(both(noted(3, null, 'onion', '1 chopped, 2 whole'), 2)[0], '6 | 2 chopped, 4 whole');
  assert.equal(both(noted(2, null, 'jalapeño', '1 seeded and minced, 1 sliced into rings'), 2)[0], '4 | 2 seeded and minced, 2 sliced into rings');
  assert.equal(both(noted(2, null, 'lemon', 'one juiced and one sliced'), 2)[0], '4 | two juiced and two sliced');
  // Divisions with mixed units, three comma-separated parts, and parenthesised shares.
  assert.equal(both(noted(1.125, 'cup', 'butter', 'divided into 1 cup and 2 tablespoons', 0.5), 2)[1], '1 cup + 2 tablespoons | divided into 2 cups and ¼ cup');
  assert.equal(both(noted(1, 'cup', 'sugar', 'divided into 1/2 cup, 1/4 cup, and 1/4 cup', 0.5), 2)[1], '1 cup | divided into 1 cup, ½ cup, and ½ cup');
  assert.equal(both(noted(2, 'cup', 'broth', 'divided (1 cup for sauce, 1 cup for rice)', 0.5), 2)[1], '2 cups | divided (2 cups for sauce, 2 cups for rice)');
  // Singular counted things, plural agreement, and plus zest on both paths.
  assert.equal(both(noted(4, 'oz', 'bacon', '1 slice cut into 1/4-inch pieces'), 2)[0], '8 oz | 2 slices cut into 1/4-inch pieces');
  assert.equal(both(noted(8, 'oz', 'bacon', '2 thick slices diced'), 0.5)[0], '4 oz | 1 thick slice diced');
  assert.equal(both(noted(1, 'l', 'vegetable stock', 'using 2 stock cubes'), 0.5)[0], '½ l | using 1 stock cube');
  assert.equal(both(noted(2, 'oz', 'baby spinach', '1 big handful'), 2)[0], '4 oz | 2 big handfuls');
  assert.equal(both(noted(2, null, 'shallot', 'or 1 small onion'), 2)[0], '4 | or 2 small onions');
  assert.equal(scaleLine('1 tbsp lime juice, plus zest of one lime', 2), '2 Tbsp lime juice, plus zest of two limes');
  assert.equal(scaleLine('1 tbsp grapefruit juice, plus zest of 1 grapefruit', 2), '2 Tbsp grapefruit juice, plus zest of 2 grapefruits');
  // Labels, per-unit rates, and x1 half-steps stay.
  assert.equal(both(noted(1, 'cup', 'milk', '(see note 1 or 2)'), 2)[0], '2 cups | (see note 1 or 2)');
  assert.equal(both(noted(1, 'lb', 'beef', 'cut in 4 slices'), 2)[0], '2 lb | cut in 4 slices');
  assert.equal(both(noted(200, 'g', 'flour', '200 g per loaf'), 2)[0], '400 g | 200 g per loaf');
  assert.equal(both(noted(1, 'cup', 'broth', '1 cup per serving'), 2)[0], '2 cups | 1 cup per serving');
  assert.equal(scaledReading(noted(13, 'oz', 'plums', '(either 2 large or 6 small)', 0.5), 1, 'imperial').steps.get('written-0')![0].notes, '(either 2 large or 3 small)');
  assert.equal(scaledReading(noted(4, null, 'crusty roll', 'or enough bread to serve 4', 0.5), 1, 'metric').steps.get('written-0')![0].notes, 'or enough bread to serve 4');
  // Real cookbook shapes: parenthesised count, weighed vs counted cuts, size-word brackets, bracketed package, stray s.
  assert.equal(both(noted(6, 'oz', 'fennel', '(5 stalks)'), 2)[0], '12 oz | (10 stalks)');
  assert.equal(both(noted(150, 'g', 'fennel', '(1 bulb)'), 2)[0], '300 g | (2 bulbs)');
  assert.equal(both(noted(2, 'pound', 'squash', 'cut into 8 rounds'), 2)[0], '4 pounds | cut into 16 rounds');
  assert.equal(both(noted(1, null, 'squash', 'cut into 8 wedges'), 2)[0], '2 | cut into 8 wedges');
  assert.equal(scaledReading(noted(2, null, 'onion', 'small (3 ounces)'), 2, 'written', '2 small (3 ounces) onions').ingredients[0].notes, 'small (3 ounces)');
  assert.equal(scaledReading(noted(1, null, 'onion', 'medium (8 ounces; 225 g)'), 2, 'written', '1 medium (8-ounce; 225g) yellow onion').ingredients[0].notes, 'medium (1 pound; 450 g)');
  // A weight after the name is what they all weigh.
  assert.equal(scaledReading(noted(2, null, 'eggplant', 'large (2 lb)'), 2, 'written', '2 large eggplants (2 lb)').ingredients[0].notes, 'large (4 lb)');
  for (const said of ['enough for one to go on each cookie', 'each cut into 6 wedges']) assert.equal(both(noted(700, 'g', 'apricots', said), 2)[0].split(' | ')[1], said);
  assert.equal(scaleLine('2 small (3 ounces) onions', 2), '4 small (3 ounces) onions');
  assert.equal(scaleLine('1 tbsp tomato paste (from 1 [15-ounce] can)', 2), '2 Tbsp tomato paste (from 2 [15-ounce] cans)');
  assert.equal(scaleLine('3 (5") or 9 (3") rounds', 2), '6 (5") or 18 (3") rounds');
});

test('a count of things said for a measured row follows the servings, and a hyphenated size keeps its numbers', () => {
  const said = (quantity: number, unit: string | null, name: string, notes: string) => both(noted(quantity, unit, name, notes), 2)[0].split(' | ')[1];
  assert.equal(said(10, 'ounce', 'leek', '4 stalks'), '8 stalks');
  assert.equal(said(2, 'pound', 'golden beet', '3 beets'), '6 beets');
  assert.equal(said(1, 'pound', 'parsnip', '2 medium parsnips (about 1 pound)'), '4 medium parsnips (about 2 pounds)');
  assert.equal(said(2, 'cup', 'diced fennel', '1 small'), '2 small');
  // Not a count of the row: a grade, a size per pound.
  assert.equal(said(1, 'pound', 'prawns', '26-30 count'), '26-30 count');
  assert.equal(said(1, 'cup', 'flour', '00 type'), '00 type');
  assert.equal(said(2, null, 'sea bass fillets', '5–7-oz. each'), '5–7-oz. each');
});

test('where the recipe counts one, a bracketed weight after the size word follows the servings', () => {
  const rows = (quantity: number, name: string, notes: string, factor: number, line: string) => {
    const shown = scaledReading(noted(quantity, null, name, notes, 0.5), factor, 'written', line);
    return [shown.ingredients[0].notes, shown.steps.get('written-0')![0].notes];
  };
  assert.deepEqual(rows(1, 'leek', 'small (6 ounces)', 0.5, '1 small (6-ounce) leek'), ['small (3 ounces)', 'small (3 ounces)']);
  assert.deepEqual(rows(1, 'turnip', 'medium (8 ounces)', 2, '1 medium (8-ounce) turnip'), ['medium (1 pound)', 'medium (1 pound)']);
  assert.deepEqual(rows(2, 'turnip', 'medium (6 ounces)', 2, '2 medium (6-ounce) turnips'), ['medium (6 ounces)', 'medium (6 ounces)']);
  assert.equal(scaleLine('1 medium (6-ounce) turnip', 2), '2 medium (6-ounce) turnip');
  assert.equal(scaleLine('1 tbsp butter (or use 1 sheet frozen pastry)', 2), '2 Tbsp butter (or use 2 sheets frozen pastry)');
});

test('one amount given in cups and again in grams or ml never reads as a sum', () => {
  const rows = (quantity: number, unit: string, notes: string, line: string, factor: number, system: 'written' | 'metric' | 'imperial') => {
    const shown = scaledReading(noted(quantity, unit, 'thing', notes), factor, system, line);
    return [shown.ingredients[0], shown.steps.get('written-0')![0]].map(row => row.notes ?? null);
  };
  const twice: [number, string, string][] = [
    [1.125, '1 cup plus 2 tbsp/160g', 'rye flour'], [1.75, '1½ cups plus ¼ cup/400ml', 'broth'],
    // Dry goods with a large second part, where the figure would fit that part alone too.
    [1.75, '1 cup plus ¾ cup/230g', 'spelt'], [1.75, '1 cup plus ¾ cup/340g', 'demerara sugar'], [1.5, '1 cup plus ½ cup/45g', 'oats'],
  ];
  for (const [quantity, said, name] of twice) {
    for (const factor of [0.5, 1, 2]) {
      for (const system of ['metric', 'imperial'] as const) assert.deepEqual(rows(quantity, 'cup', said, `${said} ${name}`, factor, system), [null, null], `${said} ${factor} ${system}`);
      assert.match(scaleLine(`${said} ${name}`, factor, 'metric'), /^[\d,½¼¾]+ (?:g|ml) /);
    }
    assert.deepEqual(rows(quantity, 'cup', said, `${said} ${name}`, 1, 'written'), [said, said]);
  }
  // Among other words the figure stays, alone.
  const among = '800g (or a mix of 1½ cups plus 2 tbsp/400g quark and 1½ cups plus 2 tbsp/400g skyr)';
  assert.equal(rows(3.25, 'cup', among, `3¼ cups/800g yoghurt (or ...)`, 2, 'metric')[0], '1,600 g (or a mix of 800 g quark and 800 g skyr)');
  // The same said of a range.
  const range = '1/2 cup to 1/2 cup plus 2 tablespoons (110g to 140g), warm';
  assert.equal(rows(0.5, 'cup', range, `${range} milk`, 1, 'metric')[0], '110g to 140g, warm');

  // The other ways recipes write it: a weight named in brackets, a packed cup, a semicolon, a dash.
  assert.deepEqual(rows(0.6875, 'cup', '½ cup (1 stick) plus 3 tablespoons/160 grams, soft', '½ cup (1 stick) plus 3 tablespoons/160 grams lard, soft', 1, 'metric'), ['soft', 'soft']);
  assert.match(scaleLine('½ cup (1 stick) plus 3 tablespoons/160 grams lard', 1, 'metric'), /^160 g(?:rams)? lard$/);
  assert.deepEqual(rows(5, 'ounce', 'about ½ tightly packed cup plus 2 tablespoons; 140g', '5 ounces muscovado', 1, 'metric'), [null, null]);
  // In US a weighed row keeps its cups and spoons, the only way to measure it without a scale.
  const cups = 'about ½ tightly packed cup plus 2 tablespoons';
  assert.deepEqual(rows(5, 'ounce', `${cups}; 140g`, '5 ounces muscovado', 1, 'imperial'), [cups, cups]);
  // The recipe's own weight stays the row's, not one worked out from its ounces.
  assert.equal(scaledReading(noted(5, 'ounce', 'muscovado', 'about ½ tightly packed cup plus 2 tablespoons; 140g'), 1, 'metric', '5 ounces muscovado').ingredients[0].amount, '140 g');
  for (const factor of [1, 2]) assert.doesNotMatch(rows(0.75, 'cup', 'warm, 1/2 cup to 1/2 cup plus 2 tablespoons (110–140 g)', '1/2 cup milk', factor, 'metric')[0]!, / plus /);

  // The reading may take the range's low end as the amount and keep the rest in the note.
  for (const factor of [1, 2]) assert.doesNotMatch(rows(0.5, 'cup', 'to ½ cup plus 2 tablespoons (110g to 140g)', '½ cup to ½ cup plus 2 tablespoons (110g to 140g) milk', factor, 'metric')[0]!, / plus /);

  // The shapes two readings of one pasted recipe gave, in every view, size and place.
  const shapes = [
    [0.5, 'cup', 'to ½ cup plus 2 tablespoons (110g to 140g)', '½ cup to ½ cup plus 2 tablespoons (110g to 140g) milk', null],
    [160, 'gram', '/160g', '1 cup plus 2 tbsp/160g flour', null], [185, 'gram', '/185g, softened', '¾ cup plus 1 tbsp/185g butter, softened', 'softened'],
  ] as const;
  for (const [quantity, unit, said, line, left] of shapes) {
    const instruction = 'Stir in the thing.';
    const reading = noted(quantity, unit, 'thing', said);
    for (const factor of [0.5, 1, 2]) for (const system of ['metric', 'imperial'] as const) {
      const cooked = cookStep({ ingredients: line, steps: instruction, reading }, { id: 'written-0', instruction }, factor, system).rows!;
      for (const note of [...rows(quantity, unit, said, line, factor, system), cooked[0].notes ?? null]) {
        assert.doesNotMatch(note ?? '', system === 'metric' ? /plus|\/\s*\d/ : /\/\s*\d/, `${said} ${factor} ${system}`);
        if (unit === 'gram') assert.equal(note, left, `${said} ${factor} ${system}`);
      }
    }
    assert.deepEqual(rows(quantity, unit, said, line, 1, 'written'), [said, said]);
  }

  // Real sums stay sums: no slash, or a figure that only says the second volume again.
  const sums: [number, string, string][] = [
    [3.33, 'tablespoon', '3 tbsp plus 1 tsp'], [4, 'teaspoon', '1 tablespoon plus 1 teaspoon, strained'], [6.5, 'teaspoon', '2 tablespoons plus ½ teaspoon, divided'],
    [5, 'tablespoon', '¼ cup plus 1 tablespoon, divided'], [5, 'teaspoon', '2 teaspoons plus 1 tablespoon'], [2.5, 'tablespoon', 'flaky, or 1 tablespoon plus 1½ teaspoons fine'],
    [6, 'tablespoon', '¼ cup plus 2 tablespoons, fresh'], [6.33, 'tablespoon', '⅓ cup plus 1 tablespoon, divided'], [5.5, 'tablespoon', '⅓ cup plus ½ teaspoon'],
    [1.125, 'cup', '1 cup plus 2 tbsp/30ml'],
  ];
  for (const [quantity, unit, said] of sums) {
    for (const factor of [1, 2]) assert.match(rows(quantity, unit, said, `${said} syrup`, factor, 'metric')[0]!, / plus /, said);
  }
  assert.equal(scaleLine('1 cup sugar, plus 2 tbsp for the top', 1, 'metric'), '237 ml sugar, plus 30 ml for the top');
});

test('one amount in two measures is read however the reading splits it', () => {
  const shown = (quantity: number, unit: string, notes: string, factor: number, system: 'metric' | 'imperial', name = 'rye flour') => {
    const line = `${notes} ${name}`;
    const page = scaledReading(noted(quantity, unit, 'thing', notes), factor, system, line);
    return [page.ingredients[0], page.steps.get('written-0')![0]].map(row => [row.amount, row.notes ?? null]);
  };
  for (const factor of [0.5, 1, 2]) {
    // The grams in the row and the cups in the note, alone or with the weight in brackets.
    for (const said of ['1 cup plus 2 tbsp', '1 cup plus 2 tbsp (160 g)', '1 cup plus 2 tbsp [160 g]']) {
      for (const [amount, note] of shown(160, 'gram', `${said}, sifted`, factor, 'metric')) assert.deepEqual([amount, note], [`${160 * factor} g`, 'sifted'], `${said} ${factor}`);
      for (const [, note] of shown(160, 'gram', `${said}, sifted`, factor, 'imperial')) assert.doesNotMatch(note!, /160|\d g/, `${said} ${factor}`);
    }
    // The line with no reading says one measure in either system.
    for (const line of ['1 cup plus 2 tbsp; 160g rye flour', '1 cup plus 2 tbsp (160 g) rye flour', '½ cup to ½ cup plus 2 tablespoons (110g to 140g) milk']) {
      assert.doesNotMatch(scaleLine(line, factor, 'imperial'), /\d\s*g|oz|lb/, `${line} ${factor}`);
      assert.doesNotMatch(scaleLine(line, factor, 'metric'), /ml|plus/, `${line} ${factor}`);
    }
    // The recipe's own grams stay, not millilitres worked out from its cups.
    for (const [quantity, said, grams] of [[0.625, '½ tightly packed cup plus 2 tablespoons/110g', 110], [1.75, '1 1/2 cups plus 1/4 cup/230g', 230], [1.125, '1 cup plus 2 tbsp (150 g)', 150]] as const) {
      for (const [amount, note] of shown(quantity, 'cup', `${said}, sifted`, factor, 'metric')) assert.deepEqual([amount, note], [`${grams * factor} g`, 'sifted'], `${said} ${factor}`);
    }
    // A figure that is more of the thing is a real addition, and the cups stay with it.
    for (const after of [' more to dust', ', extra', ', for the top', ' to serve']) {
      const line = `1 cup plus 2 tbsp/30g${after}`;
      assert.match(scaleLine(line, factor, 'metric'), /ml plus .*g/, line);
      assert.match(scaleLine(line, factor, 'imperial'), /(cup|Tbsp).* plus .*(oz|g)/, line);
    }
    for (const system of ['metric', 'imperial'] as const) assert.equal(oneMeasure('1 cup plus 2 tbsp/30g divided', system), '1 cup plus 2 tbsp/30g divided');
    // Brackets that hold words stay.
    for (const system of ['metric', 'imperial'] as const) {
      assert.match(scaleLine('1 cup (sifted) plus 2 tbsp/160g flour', factor, system), /\(sifted\)/);
      for (const [, note] of shown(1.125, 'cup', '1 cup (sifted) plus 2 tbsp/160g', factor, system)) assert.match(note!, /\(sifted\)/);
    }
  }
});

test('a number in brackets follows the servings only where what it counts is known', () => {
  const notes = (line: string) => /\(.*\)/.exec(scaleLine(line, 2))![0];
  for (const said of ['16-20 count', '21-25 count', '100 proof', '12 yr', '2020 Pinot', '110 f']) assert.equal(notes(`1 cup thing (${said})`), `(${said})`);
  assert.equal(notes('1 cup mashed banana (3 bananas)'), '(6 bananas)');
  assert.equal(notes('6 oz fennel (1 bulb)'), '(2 bulbs)');
  assert.equal(notes('1 cup diced onion (1 large)'), '(2 large)');
});

test('one by one, a pronoun, a ratio, a rate and a temperature letter stay', () => {
  const said = (quantity: number, unit: string | null, words: string) => both(noted(quantity, unit, 'thing', words), 2)[0].split(' | ')[1];
  assert.equal(said(2, null, 'added 1 by 1'), 'added 1 by 1');
  assert.equal(said(2, null, 'a small one and a large one'), 'a small one and a large one');
  assert.equal(said(1, 'lb', 'about 80/20'), 'about 80/20');
  assert.equal(said(1, 'cup', 'about 30 olives per 1 cup'), 'about 30 olives per 1 cup');
  assert.equal(said(1, 'cup', 'about 110 F'), 'about 110 F');
});

test('every share of a divided amount stays in metric', () => {
  const words = 'divided into 1/2 cup, 1/4 cup, and 1/4 cup';
  assert.equal(scaledReading(noted(1, 'cup', 'buttermilk', words), 2, 'metric').ingredients[0].notes, 'divided into 237 ml, 118 ml, and 118 ml');
});

// Each text with its number said in words, and the same text with digits (JUL-531).
const SAID_BOTH_WAYS: [string, string][] = [
  ['Serves four', 'Serves 4'], ['Serves: Four', 'Serves: 4'], ['Serves six to eight', 'Serves 6 to 8'], ['four-six servings', '4-6 servings'],
  ['Makes twelve', 'Makes 12'], ['about twenty-four bars', 'about 24 bars'], ['Makes forty cookies', 'Makes 40 cookies'], ['four dozen', '4 dozen'],
  ['Makes twelve rolls; serves six', 'Makes 12 rolls; serves 6'], ['Serves five at lunch, or seven at supper', 'Serves 5 at lunch, or 7 at supper'],
  ['one 9-inch pan', '1 9-inch pan'], ['two-layer cake', '2-layer cake'], ['two 20cm cakes', '2 20cm cakes'], ['six-ounce portions', '6-ounce portions'],
];

test('a number of servings said in words is the number the same words give with digits', () => {
  const made = (words: string) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(SAID_BOTH_WAYS.map(([words]) => made(words)), SAID_BOTH_WAYS.map(([, digits]) => made(digits)));
  assert.deepEqual(['Serves four', 'Serves six to eight', 'Makes twelve', 'two-layer cake'].map(made), [4, 6, 12, null]);
});

test('words are read only where the digits give no number, save right after "serves"', () => {
  const made = (words: string) => servingsOf({ kind: 'written', yield: words });
  // The digits come first: one tray is for the people the text counts.
  assert.deepEqual(['One tray of flapjacks, to feed 10-12', 'Makes 12 rolls; serves six'].map(made), [10, 12]);
  // A number before a half-litre is not glued to the half.
  assert.equal(made('Fills three ½-litre bottles'), 3);
  assert.deepEqual(['Serves five at lunch, 7 at supper', 'Serves six, about 1 cup each', 'Feeds about five, or 10 as a snack', 'A serving: two, with 1 roll'].map(made), [5, 6, 5, 2]);
  assert.deepEqual(['a few', 'a couple of loaves', 'one hundred cookies', 'Serves someone', 'the second batch', 'one-pot supper'].map(made), [null, null, null, null, null, null]);
});

// Ordinary texts a review of the first reading of number words got wrong.
test('a range of dozens, "Servings:", a size said in words, a half and a compound are read as digits are', () => {
  const made = (words: string) => servingsOf({ kind: 'written', yield: words });
  assert.deepEqual(['Makes four to six dozen cookies', 'Makes two to three dozen cookies'].map(made), ['Makes 4 to 6 dozen cookies', 'Makes 2 to 3 dozen cookies'].map(made));
  assert.equal(made('Servings: four, about 1 cup each'), 4);
  assert.deepEqual(['A two-layer cake, serves eight', 'One-pot meal, serves four'].map(made), [8, 4]);
  assert.deepEqual(['Makes one and a half loaves', 'Makes two and a half cups of sauce', 'one and a half dozen'].map(made), [1.5, 2.5, 18]);
  assert.deepEqual(['Makes all-in-one supper', 'A catch-all-one bake'].map(made), [null, null]);
  // A dozen already read is not displaced by a number said before it.
  assert.equal(made('Fills four tins, about a dozen'), 12);
});

test('cans counted in brackets follow the servings, and a weight beside portions reads as before', () => {
  assert.equal(scaleLine('3 cups pumpkin (2 small cans)', 2), '6 cups pumpkin (4 small cans)');
  const portions = '250 g, fresh, divided into 4 equal portions';
  assert.equal(scaledReading(noted(9, 'ounce', 'udon', portions), 1, 'metric').ingredients[0].notes, 'fresh, divided into 4 equal portions');
});

test('the weight said before a division still stands for the row, and counted sticks share nothing out', () => {
  const shown = (quantity: number, unit: string, words: string) => {
    const row = scaledReading(noted(quantity, unit, 'thing', words), 1, 'metric').ingredients[0];
    return [row.amount, row.notes];
  };
  assert.deepEqual(shown(1, 'cup', '225 g, divided into ½ cup for the dough and ½ cup for the filling'), ['225 g', 'divided into ½ cup for the dough and ½ cup for the filling']);
  const doubled = scaledReading(noted(1, 'cup', 'thing', 'divided into ½ cup for the dough and ½ cup for the filling'), 2, 'metric').ingredients[0].notes;
  assert.equal(doubled, 'divided into 237 ml for the dough and 237 ml for the filling');
  assert.deepEqual(shown(9, 'ounce', '250 g, divided into 4 sticks'), ['250 g', 'divided into 4 sticks']);
  for (const words of ['divided into ½ cup, ¼ cup and ¼ cup', 'divided into about ½ cup, ¼ cup and ¼ cup']) {
    assert.match(scaledReading(noted(1, 'cup', 'cream', words), 2, 'metric').ingredients[0].notes!, /^divided into (?:about )?237 ml, 118 ml and 118 ml$/, words);
  }
  assert.equal(scaleLine('2 cups chopped celery (3 ribs)', 2), '4 cups chopped celery (6 ribs)');
});

test('a weight said after the shares still stands for the row, on the page and in a cook step', () => {
  const division = 'divided into ½ cup for the batter and ½ cup for the topping';
  const instruction = 'Fold in the chocolate chips.';
  for (const words of [`${division}, 170 g`, `(${division}), 170 g`]) {
    const ingredients = `1 cup chocolate chips, ${words}`;
    const reading = noted(1, 'cup', 'chocolate chips', words, 0.5);
    for (const [factor, whole, half] of [[1, '170 g', '85 g'], [2, '340 g', '170 g']] as const) {
      const row = scaledReading(reading, factor, 'metric', ingredients).ingredients[0];
      const { rows } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor, 'metric');
      assert.deepEqual([row.amount, rows![0].amount], [whole, half], `${words} x${factor}`);
      assert.doesNotMatch(`${row.notes} ${rows![0].notes}`, /170 g|340 g/, `${words} x${factor}`);
    }
  }
  // A total of the shares' own kind, said after the bracket that holds them has closed.
  for (const [quantity, unit, words, row1, cook1, row2, cook2] of [
    [1, 'cup', '(divided into ¼ cup for the dressing and ¾ cup for the marinade), 250 ml', '250 ml', '63 ml', '500 ml', '125 ml'],
    [1, 'lb', '(divided into 4 oz for the sauce and 12 oz for the patties), 450 g', '450 g', '113 g', '900 g', '225 g'],
  ] as const) {
    const ingredients = `${quantity} ${unit} thing ${words}`;
    const reading = noted(quantity, unit, 'thing', words, 0.25);
    for (const [factor, whole, part] of [[1, row1, cook1], [2, row2, cook2]] as const) {
      const row = scaledReading(reading, factor, 'metric', ingredients).ingredients[0];
      const { rows } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor, 'metric');
      assert.deepEqual([row.amount, rows![0].amount], [whole, part], `${words} x${factor}`);
      assert.doesNotMatch(`${row.notes} ${rows![0].notes}`, /\), /, `${words} x${factor}`);
    }
  }
  // Square brackets close the shares as round ones do.
  const square = '[divided into ¼ cup for dressing and ¾ cup for marinade], 250 ml';
  for (const [share, one, two] of [[0.25, '63 ml', '125 ml'], [0.75, '188 ml', '375 ml']] as const) {
    const ingredients = `1 cup thing ${square}`;
    const reading = noted(1, 'cup', 'thing', square, share);
    for (const [factor, whole, part] of [[1, '250 ml', one], [2, '500 ml', two]] as const) {
      const row = scaledReading(reading, factor, 'metric', ingredients).ingredients[0];
      const { rows } = cookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor, 'metric');
      assert.deepEqual([row.amount, rows![0].amount], [whole, part], `share ${share} x${factor}`);
      assert.doesNotMatch(`${row.notes} ${rows![0].notes}`, /\], /, `share ${share} x${factor}`);
    }
  }
  for (const shares of ['divided into ½ cup, ¼ cup and ¼ cup', 'divided into 100 g, 50 g and 50 g', 'divided into 100 g, 50 g, 50 g']) {
    assert.equal(scaledReading(noted(1, 'cup', 'cream', shares), 1, 'metric').ingredients[0].notes!.split(/,| and /).length, 3, shares);
  }
  // A count in brackets is the step's own equivalent, as with bananas: only a note on the use stays whole.
  assert.match(both(noted(1, 'cup', 'celery', '2 ribs', 0.25), 2)[1], /\| 1 rib$/);
});

test('a note of a thousand numbers is read at once', () => {
  const words = '1 '.repeat(1000);
  const from = performance.now();
  assert.equal(scaledReading(noted(4, null, 'onion', words), 2).ingredients[0].notes, words);
  assert.ok(performance.now() - from < 1000);
});
