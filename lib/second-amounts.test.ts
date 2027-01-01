import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from './scale.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import { grows, mentions, type Context } from './second-amounts.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';

const words = { number: String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½¼¾]|\d+\/\d+|\d*\.\d+|\d+|[½¼¾])`, unit: 'cups?|tbsp|tsp|oz|ounces?|lbs?|grams?|g|kg|ml|cans?|cloves?' };
const line: Context = { packaged: false, pieces: false, beforeName: false, quantity: null, resized: true, repeats: () => false, holds: () => false };
const growing = (text: string, context: Partial<Context> = {}) => {
  const all = mentions(text, words);
  const said = { ...line, ...context };
  return all.filter((_, index) => grows(text, all, index, words, said)).map(one => text.slice(one.start, one.end));
};

test('a weight, a volume or a marked count further along follows the servings', () => {
  assert.deepEqual(growing('light (110 grams)'), ['110 grams']);
  assert.deepEqual(growing('about 4'), ['4']);
  assert.deepEqual(growing('or 2 sweet ones'), ['2']);
  assert.deepEqual(growing('from one 15-ounce can'), ['one']);
  assert.deepEqual(growing('two 8-oz bottles'), ['two']);
  assert.deepEqual(growing('(2 x 400g tins)'), ['2']);
  assert.deepEqual(growing('(2 carrots yield 3/4 cup)'), ['2', '3/4 cup']);
  assert.deepEqual(growing('fresh, 4 or 5 sprigs', { quantity: 4 }), ['4 or 5']);
});

test('the size of one, a cut, a time or a share stays', () => {
  for (const text of ['14-ounce can', '400 g each', '15 oz per tin', '15 oz (425 g) can', '2 bottles (750 ml)',
    'sliced into 1/2-inch rounds', 'cut into 4 even portions', 'soaked 5 minutes', 'a 50/50 mix', '85% cocoa', '200 C',
    '2–3 cm yields 1 tbsp']) {
    if (!text.includes('bottles')) assert.deepEqual(growing(text), [], text);
  }
  // The bottles are counted; what one holds is not.
  assert.deepEqual(growing('2 bottles (750 ml)'), ['2']);
});

test('what the line itself says can make a weight a size', () => {
  assert.deepEqual(growing('(about 6 oz)', { pieces: true }), []);
  assert.deepEqual(growing('(about 24 oz in total)', { pieces: true }), ['24 oz']);
  assert.deepEqual(growing('14 oz, or 2 cups cooked', { packaged: true }), ['2 cups']);
  assert.deepEqual(growing(' (3 lb) chicken', { beforeName: true }), []);
});

// ---- what the cook reads: an invented line of each shape, at half, double and triple

const SIZES = [0.5, 2, 3];

/** A line kept as written, and what it says at half, double and triple. */
const KEPT: [string, ...string[]][] = [
  ['½cup/110 grams soft brown sugar', '¼ cup/55 grams soft brown sugar', '1 cup/220 grams soft brown sugar', '1½ cups/330 grams soft brown sugar'],
  ['1/2 cup (8 Tbsp; 113g) salted butter', '¼ cup (¼ cup; 56½g) salted butter', '1 cup (1 cup; 226g) salted butter', '1½ cups (1½ cups; 339g) salted butter'],
  ['1 cup 180 ml plain yogurt', '½ cup 90 ml plain yogurt', '2 cups 360 ml plain yogurt', '3 cups 540 ml plain yogurt'],
  ['300 grams (1 cup) cottage cheese', '150 grams (½ cup) cottage cheese', '600 grams (2 cups) cottage cheese', '900 grams (3 cups) cottage cheese'],
  ['600g (2 x 300g tins) lentils', '300g (1 x 300g tin) lentils', '1,200g (4 x 300g tins) lentils', '1,800g (6 x 300g tins) lentils'],
  ['4 cups stock (from two 14-ounce cans)', '2 cups stock (from one 14-ounce can)', '8 cups stock (from four 14-ounce cans)', '12 cups stock (from six 14-ounce cans)'],
  ['4 to 5 small turnips (2 pounds total)', '2 to 2½ small turnips (1 pound total)', '8 to 10 small turnips (4 pounds total)', '12 to 15 small turnips (6 pounds total)'],
  ['1 pound dough (or 1/2 of the other dough)', '8 ounces dough (or ¼ of the other dough)', '2 pounds dough (or 1 of the other dough)', '3 pounds dough (or 1½ of the other dough)'],
  ['2 small beets (200g)', '1 small beet (100g)', '4 small beets (400g)', '6 small beets (600g)'],
  ['2 limes (2 limes yield 3 Tbsp juice)', '1 lime (1 lime yields 1½ Tbsp juice)', '4 limes (4 limes yield ¼ cup + 2 Tbsp juice)', '6 limes (6 limes yield ½ cup + 1 Tbsp juice)'],
];

test('a line kept as written says one amount', () => {
  for (const [line, ...said] of KEPT) assert.deepEqual(SIZES.map(factor => scaleLine(line, factor)), said, line);
});

type Read = [number, string | null, string, string, ...string[]];

/** A read row (quantity, unit, name, note), and its amount, name and note at half, double and triple. */
const READ: Read[] = [
  [0.5, 'cup', 'brown sugar', 'dark (110 grams)', '¼ cup brown sugar, dark (55 grams)', '1 cup brown sugar, dark (220 grams)', '1½ cups brown sugar, dark (330 grams)'],
  [4, 'sprig', 'thyme', 'fresh, 4 or 5 sprigs', '2 sprigs thyme, fresh, 2 or 2½ sprigs', '8 sprigs thyme, fresh, 8 or 10 sprigs', '12 sprigs thyme, fresh, 12 or 15 sprigs'],
  [1, 'tsp', 'chili paste', 'lower end of 1 to 2 teaspoons', '½ tsp chili paste, lower end of ½ to 1 teaspoon',
    '2 tsp chili paste, lower end of 2 teaspoons to 1 tablespoon + 1 teaspoon', '1 Tbsp chili paste, lower end of 1 to 2 tablespoons'],
  [800, 'g', 'lentil', 'two 400 g tins, drained', '400 g lentil, one 400 g tin, drained', '1,600 g lentil, four 400 g tins, drained', '2,400 g lentil, six 400 g tins, drained'],
  [10, 'cup', 'apple', 'about 7–8 medium apples', '5 cups apple, about 3½–4 medium apples', '20 cups apple, about 14–16 medium apples', '30 cups apple, about 21–24 medium apples'],
];

const reading = (quantity: number, unit: string | null, name: string, notes: string) =>
  ({ version: 1 as const, ingredients: [{ id: 'a', line: 0, quantity, unit, name, notes }], steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }] });

test('a recipe Julia has read says one amount, on the page, in cook mode and on the shopping list', () => {
  for (const [quantity, unit, name, notes, ...said] of READ) {
    const read = reading(quantity, unit, name, notes);
    SIZES.forEach((factor, at) => {
      const [row] = scaledReading(read, factor).ingredients;
      assert.equal(`${row.amount} ${row.name}, ${row.notes}`, said[at], notes);
      const content = { kind: 'written' as const, ingredients: 'x', steps: 'x', reading: read };
      const step = scaledCookStep(content, { id: 'written-0', instruction: 'x' }, factor);
      assert.equal(step.rows![0].notes, row.notes, notes);
      const [item] = itemsFromRecipe({ id: 'r', title: 't', content }, factor);
      assert.equal(item.amount, row.amount, notes);
    });
  }
});

test('the size of one package or piece stays, on both paths', () => {
  const stays: [string, number, string | null, string][] = [
    ['2 (14-ounce) cans beans', 2, 'can', '14-ounce can'],
    ['2 x 400g tins tomatoes', 2, 'can', '400 g per tin'],
    ['2 aubergines (about 400g each)', 2, null, 'about 400 g each'],
    ['2 cod fillets (about 12 oz)', 2, null, 'about 12 oz'],
    ['2 potatoes, cut into 1/2-inch cubes', 2, null, 'cut into 1/2-inch cubes'],
  ];
  for (const [line, quantity, unit, notes] of stays) {
    const size = /\d[\d./]*[ -]?(?:ounce|oz|g|inch)\b/.exec(line)![0];
    assert.ok(scaleLine(line, 2).includes(size), line);
    assert.equal(scaledReading(reading(quantity, unit, line.includes('cod') ? 'cod fillet' : 'x', notes), 2).ingredients[0].notes, notes, line);
  }
});

test('at the original size every line says what it said', () => {
  for (const [line] of KEPT) assert.equal(scaleLine(line, 1), line);
  for (const [quantity, unit, name, notes] of READ) assert.equal(scaledReading(reading(quantity, unit, name, notes), 1).ingredients[0].notes, notes);
});

test('doubled kilograms and litres are not rounded to halves', () => {
  assert.deepEqual([0.5, 2, 3].map(factor => scaleLine('1.1 kg potatoes', factor)), ['0.55 kg potatoes', '2.2 kg potatoes', '3.3 kg potatoes']);
  assert.equal(scaleLine('1.1kg potatoes', 2), '2.2kg potatoes');
  assert.equal(scaleLine('1.1 to 1.3 kg potatoes', 2), '2.2 to 2.6 kg potatoes');
  assert.equal(scaleLine('1 litre stock', 2), '2 litres stock');
  assert.equal(scaleLine('1.3 l stock', 2), '2.6 l stock');
  assert.equal(scaledReading(reading(1.1, 'kg', 'onion', 'red'), 2).ingredients[0].amount, '2.2 kg');
  assert.equal(scaleLine('1.1 kg potatoes', 1), '1.1 kg potatoes');
});

test('two brackets in a row: the weight in the first follows the servings', () => {
  const read = reading(2.125, 'cup', 'oat flour', '(240g) (sifted twice)');
  const said = (system: 'written' | 'metric' | 'imperial') => [1, 0.5, 2].map(factor => {
    const [row] = scaledReading(read, factor, system, '2 1/8 cups (240g) oat flour (sifted twice)').ingredients;
    return `${row.amount}, ${row.notes}`;
  });
  assert.deepEqual(said('written'), ['2 cups + 2 tablespoons, (240g) (sifted twice)', '1 cup + 1 tablespoon, (120g) (sifted twice)', '4¼ cups, (480g) (sifted twice)']);
  assert.deepEqual(said('metric'), ['240 g, (240 g) (sifted twice)', '120 g, (120 g) (sifted twice)', '480 g, (480 g) (sifted twice)']);
  assert.deepEqual(said('imperial'), ['2 cups + 2 tablespoons, (8½ oz) (sifted twice)', '1 cup + 1 tablespoon, (4 oz) (sifted twice)', '4¼ cups, (1 lb 1 oz) (sifted twice)']);
});

test('eggs, yolks and whites counted in a note stay whole', () => {
  // [line or name and note, at half, at one and a half]
  const kept = [
    ['2 large eggs (plus 1 egg yolk)', '1 large egg (plus 1 egg yolk)', '3 large eggs (plus 2 egg yolks)'],
    ['2 large eggs (plus 1 yolk)', '1 large egg (plus 1 yolk)', '3 large eggs (plus 2 yolks)'],
    ['2 large eggs (plus 1 egg white)', '1 large egg (plus 1 egg white)', '3 large eggs (plus 2 egg whites)'],
    ['1/2 cup pumpkin puree (or 1 egg)', '¼ cup pumpkin puree (or 1 egg)', '¾ cup pumpkin puree (or 2 eggs)'],
    ['2 large eggs (or 3 small ones)', '1 large egg (or 2 small ones)', '3 large eggs (or 5 small ones)'],
    ['1/2 cup egg whites (about 3)', '¼ cup egg whites (about 2)', '¾ cup egg whites (about 5)'],
  ];
  for (const [text, half, more] of kept) {
    assert.deepEqual([scaleLine(text, 0.5), scaleLine(text, 1), scaleLine(text, 1.5)], [half, text, more], text);
  }
  const read: [number, string | null, string, string, string, string][] = [
    [2, null, 'eggs', 'large (plus 1 egg yolk)', 'large (plus 1 egg yolk)', 'large (plus 2 egg yolks)'],
    [2, null, 'eggs', 'plus 1 egg white', 'plus 1 egg white', 'plus 2 egg whites'],
    [0.5, 'cup', 'pumpkin puree', 'or 1 egg', 'or 1 egg', 'or 2 eggs'],
    [2, null, 'eggs', 'large, or 3 small', 'large, or 2 small', 'large, or 5 small'],
  ];
  for (const [quantity, unit, name, notes, half, more] of read) {
    const at = (factor: number) => scaledReading({ version: 1, steps: [], ingredients: [{ id: 'a', line: 0, quantity, unit, name, notes }] }, factor).ingredients[0].notes;
    assert.deepEqual([at(0.5), at(1), at(1.5)], [half, notes, more], notes);
  }
});

test('a yolk added inside a bracket stays whole', () => {
  assert.equal(scaleLine('1 cup custard (about 2 eggs plus 1 yolk)', 0.5), '½ cup custard (about 1 egg plus 1 yolk)');
});

test('a pack is a package: the packs are counted and the size of one stays', () => {
  assert.deepEqual([scaleLine('2 x 200g packs butter', 2), scaleLine('2 (200g) packs butter', 2), scaleLine('400g butter (2 x 200g packs)', 2), scaleLine('400g butter (from two 200g packs)', 0.5)],
    ['4 x 200g packs butter', '4 (200g) packs butter', '800g butter (4 x 200g packs)', '200g butter (from one 200g pack)']);
  const note = (quantity: number, unit: string, notes: string) => scaledReading({ version: 1, steps: [], ingredients: [{ id: 'b', line: 0, quantity, unit, name: 'butter', notes }] }, 2).ingredients[0].notes;
  assert.deepEqual([note(400, 'g', '2 x 200g packs'), note(2, 'pack', '200g'), note(2, 'packs', '(200g)')], ['4 x 200g packs', '200g', '(200g)']);
});

test('a size in brackets before the food of a line kept as written stays', () => {
  assert.equal(scaleLine('2 (3 pound) chickens', 2), '4 (3 pound) chickens');
});
