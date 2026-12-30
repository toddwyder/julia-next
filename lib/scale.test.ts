import assert from 'node:assert/strict';
import test from 'node:test';

import { fromStoredRecipe } from './recipe-display.js';
import { SAMPLE_ANSWER } from './recipe-reading/stand-in.js';
import { scaleAmount, scaleLine, seasonNote, servingsOf, servingsText, unchangedNote } from './scale.ts';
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
