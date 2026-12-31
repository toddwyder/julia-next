// JUL-526, the lines the pictures of real recipes showed: a range takes the plural, a counted part
// takes the count, a range is said once, and nothing missing gets an amount. Every line is invented.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { scaleLine } from './scale.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';
import { combine } from './shopping/list.ts';
import { cookStep } from './cook-step.ts';
import type { System } from './units.ts';

const reading = (quantity: number, unit: string | null, name: string, notes: string | null = null): Reading =>
  ({ version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name, notes }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] });

const row = (read: Reading, line: string, factor: number, system: System = 'written') => {
  const [said] = scaledReading(read, factor, system, line).ingredients;
  return [said.amount, said.name, said.notes].filter(Boolean).join(' | ');
};
/** Half, original and double, which metric and imperial must say too. */
const sizes = (read: Reading, line: string) => {
  const written = [0.5, 1, 2].map(factor => row(read, line, factor));
  for (const system of ['metric', 'imperial'] as const) assert.deepEqual([0.5, 1, 2].map(factor => row(read, line, factor, system)), written);
  return written;
};
const listed = (read: Reading, line: string, factor: number) =>
  itemsFromRecipe({ id: 'r', title: 'Recipe', content: { kind: 'written', ingredients: line, reading: read } }, factor);

test('a range that reaches above one takes the plural', () => {
  assert.deepEqual(sizes(reading(1, null, 'shallot leaf', '1-2'), '1-2 shallot leaves'),
    ['½-1 | shallot leaf', '1-2 | shallot leaves', '2-4 | shallot leaves']);
  assert.equal(row(reading(2, null, 'mint leaf', '2-3, torn'), '2-3 mint leaves, torn', 0.5), '1-1½ | mint leaves | torn');
});

test('a range in the note is said once, in place of the amount, at every size', () => {
  assert.deepEqual(sizes(reading(2, null, 'basil leaf', '2-3, torn'), '2-3 torn basil leaves'),
    ['1-1½ | basil leaves | torn', '2-3 | basil leaves | torn', '4-6 | basil leaves | torn']);
  assert.equal(row(reading(2, 'sprig', 'thyme', '2-3 sprigs, picked'), '2-3 sprigs thyme, picked', 1), '2-3 sprigs | thyme | picked');
  // A range of something else stays where it is.
  assert.equal(row(reading(2, null, 'leek', '2-3 inches long'), '2 leeks, 2-3 inches long', 1), '2 | leeks | 2-3 inches long');
  assert.equal(listed(reading(2, null, 'basil leaf', '2-3, torn'), '2-3 torn basil leaves', 1)[0].amount, '2-3');
});

test('a range in the note keeps its unit at the recipe\'s own size', () => {
  assert.equal(row(reading(6, 'tablespoon', 'stock', '6 to 9 tablespoons, divided'), '6 to 9 tablespoons stock, divided', 1), '6 to 9 tablespoons | stock | divided');
});

test('a counted part takes the count, and the plant is never made plural', () => {
  assert.deepEqual(sizes(reading(4, null, 'mint', 'leaves'), '4 leaves mint'), ['2 | mint leaves', '4 | mint leaves', '8 | mint leaves']);
  assert.deepEqual(sizes(reading(1, null, 'mint', 'leaf'), '1 leaf mint'), ['½ | mint leaf', '1 | mint leaf', '2 | mint leaves']);
  assert.equal(row(reading(3, null, 'thyme', 'sprigs, rinsed'), '3 thyme sprigs, rinsed', 1), '3 | thyme sprigs | rinsed');
  const step = { id: 'written-0', instruction: 'Add the mint.' };
  const content = { ingredients: '4 leaves mint', steps: step.instruction, reading: reading(4, null, 'mint', 'leaves') };
  assert.deepEqual(scaledCookStep(content, step, 2).rows!.map(said => `${said.amount} ${said.name}`), ['8 mint leaves']);
});

test('lines whose part is not only counted stay', () => {
  assert.equal(row(reading(2, 'clove', 'garlic'), '2 cloves garlic', 1), '2 cloves | garlic');
  assert.equal(row(reading(1, 'bunch', 'mint', 'leaves picked'), '1 bunch mint, leaves picked', 2), '2 bunches | mint | leaves picked');
  assert.equal(row(reading(3, 'cup', 'basil', 'leaves only'), '3 cups basil, leaves only', 1), '3 cups | basil | leaves only');
  assert.equal(row(reading(1, null, 'cabbage', 'leaves'), '1 cabbage, leaves', 1), '1 | cabbage | leaves');
  assert.equal(row(reading(2, null, 'bay leaf'), '2 bay leaves', 0.5), '1 | bay leaf');
});

test('the shopping list says the count of the part, and joins the plant as before', () => {
  const items = [2, 1].flatMap(factor => listed(reading(4, null, 'mint', 'leaves'), '4 leaves mint', factor));
  assert.deepEqual(items.map(item => `${item.amount} ${item.name}`), ['8 leaves mint', '4 leaves mint']);
  const lines = combine(items.map((item, i) => ({ ...item, id: `${i}`, done: false, createdAt: `${i}` })));
  assert.deepEqual(lines.map(line => `${line.amount} ${line.name}`), ['12 leaves mint']);
});

const cooked = (line: string, instruction: string) => cookStep({ ingredients: line, steps: instruction }, { id: 'written-0', instruction })
  .pieces.map(piece => piece.text ?? `[${piece.amount}] `).join('');

test('an ingredient that is said to be absent gets no amount', () => {
  const line = '2 tablespoons treacle';
  for (const step of ['Check there is no treacle left in the jug.', 'Bake it without treacle.', 'Scrape so no more treacle is stuck.', 'Pour in the remaining treacle.']) {
    assert.equal(cooked(line, step), step);
  }
  // The amount is not handed on to a later mention, and no new one appears.
  for (const step of ['Pour in the remaining treacle and set the treacle jug aside.', 'Stir in the remaining two tablespoons of treacle.']) {
    assert.equal(cooked(line, step), step);
  }
  assert.equal(cooked('2 tablespoons treacle\n1 cup oats', 'Toast the oats without fat until no longer pale. Stir in the treacle.'), 'Toast [1 cup] oats without fat until no longer pale. Stir in [2 tablespoons] treacle.');
  assert.equal(cooked('2 tablespoons treacle\n1 cup oats', 'Toast the oats and the nuts until no longer pale. Stir in the treacle.'), 'Toast [1 cup] oats and the nuts until no longer pale. Stir in [2 tablespoons] treacle.');
  assert.equal(cooked(line, 'Stir in the treacle.'), 'Stir in [2 tablespoons] treacle.');
  assert.equal(cooked(line, 'Without stirring, pour the treacle.'), 'Without stirring, pour [2 tablespoons] treacle.');
  assert.equal(cooked('2 tablespoons butter', 'Add the remaining 2 tablespoons butter.'), 'Add the remaining 2 tablespoons butter.');
});

test('what is left over keeps a share the reading worked out, and loses the whole amount', () => {
  const instruction = 'Pour over the remaining treacle.';
  const at = (share: number) => {
    const read = reading(2, 'tablespoon', 'treacle');
    read.steps = [{ line: 0, uses: [{ ingredientId: 'i', share }] }];
    return cookStep({ ingredients: '2 tablespoons treacle', steps: instruction, reading: read }, { id: 'written-0', instruction })
      .pieces.map(piece => piece.text ?? `[${piece.amount}]`).join('');
  };
  assert.equal(at(1), instruction);
  assert.match(at(0.5), /\[1 tablespoon\]/);
  const step = 'Check there is no treacle left.';
  const read = reading(2, 'tablespoon', 'treacle');
  read.steps = [{ line: 0, uses: [{ ingredientId: 'i', share: 0.5 }] }];
  assert.equal(cookStep({ ingredients: '2 tablespoons treacle', steps: step, reading: read }, { id: 'written-0', instruction: step }).pieces.map(piece => piece.text ?? `[${piece.amount}]`).join(''), step);
  // What is being done is not what is absent.
  assert.equal(cooked('2 tablespoons treacle', 'Fold without over-mixing the treacle.'), 'Fold without over-mixing [2 tablespoons] treacle.');
  assert.equal(cooked('1 cup feta', 'Fold without over-mixing so the feta stays whole.'), 'Fold without over-mixing so [1 cup] feta stays whole.');
});

test('an article after "without" stays, and what only happens to a food keeps its amount', () => {
  for (const [line, step] of [['2 tablespoons oil', 'Roast the peppers without the oil.'], ['2 tablespoons olive oil', 'Roast the peppers without the olive oil.'],
    ['1 egg yolk', 'Make it without a yolk.']]) assert.equal(cooked(line, step), step);
  assert.equal(cooked('2 tablespoons butter', 'Melt without the butter burning.'), 'Melt without [2 tablespoons] butter burning.');
  assert.equal(cooked('2 tablespoons butter', 'Melt without butter burning.'), 'Melt without [2 tablespoons] butter burning.');
});

test('half of a doubled recipe says the whole range, and so does a third of a tripled one', () => {
  const step = 'Add some stock.';
  const said = (share: number, factor: number, system: System = 'written') => {
    const read = reading(6, 'tablespoon', 'stock', '6 to 9 tablespoons, divided');
    read.steps = [{ line: 0, uses: [{ ingredientId: 'i', share }] }];
    return scaledCookStep({ ingredients: '6 to 9 tablespoons stock, divided', steps: step, reading: read }, { id: 'written-0', instruction: step }, factor, system).rows![0].amount;
  };
  assert.equal(said(0.5, 2), '6 to 9 tablespoons');
  assert.equal(said(0.5, 2, 'imperial'), '6 to 9 tablespoons');
  assert.equal(said(1 / 3, 3), '6 to 9 tablespoons');
  assert.equal(said(0.333333, 3), '6 to 9 tablespoons');
  assert.equal(said(0.5, 1), '3 tablespoons to ¼ cup + ½ tablespoon');
});

test('a length in the note is no range of the food', () => {
  for (const factor of [0.5, 1, 2]) {
    for (const note of ['2-3 inches long', '2 to 3 cm thick']) {
      assert.match(row(reading(2, null, 'leek', note), `2 leeks, ${note}`, factor), new RegExp(`\\| ${note}$`));
    }
  }
});

test('a size of two or three lengths never scales, in the line or in the note', () => {
  assert.equal(scaleLine('1 sheet puff pastry, 23 x 36 cm', 0.5), '½ sheet puff pastry, 23 x 36 cm');
  assert.equal(scaleLine('2 naan (20 x 15 cm)', 2), '4 naans (20 x 15 cm)');
  assert.equal(scaleLine('1 sheet 23x36cm pastry', 2), '2 sheets 23x36cm pastry');
  assert.equal(scaleLine('1 tin (20 × 20 × 5 cm)', 2), '2 tins (20 × 20 × 5 cm)');
  assert.equal(scaleLine('2 x 400 g tins tomatoes', 2), '4 x 400 g tins tomatoes');
  assert.match(row(reading(1, 'sheet', 'puff pastry', '23 x 36 cm'), '1 sheet puff pastry, 23 x 36 cm', 2), /23 x 36 cm$/);
  assert.match(row(reading(2, null, 'naan', '20 x 15 cm'), '2 naan (20 x 15 cm)', 2), /20 x 15 cm$/);
});

test('a counted food in a note takes its plural', () => {
  const lime = (quantity: number, name: string, note: string) => reading(quantity, 'gram', name, note);
  const juice = '30 grams (2 tablespoons, from about 1 lime) lime juice';
  const zest = '4 grams (2 teaspoons, from about 1 lime) lime zest';
  assert.match(row(lime(30, 'lime juice', '2 tablespoons, from about 1 lime'), juice, 2), /from about 2 limes$/);
  assert.match(row(lime(30, 'lime juice', '2 tablespoons, from about 1 lime'), juice, 0.5), /from about ½ lime$/);
  assert.match(row(lime(4, 'lime zest', '2 teaspoons, from about 1 lime'), zest, 2), /from about 2 limes$/);
  assert.match(scaleLine(juice, 2), /from about 2 limes\)/);
  assert.match(scaleLine(juice, 1), /from about 1 lime\)/);
  assert.match(scaleLine('1 cup pulp (from about 1 medium quince), sieved', 2), /about 2 medium quinces\)/);
  // What is not a food counted alone stays.
  assert.match(scaleLine('1 cup stock (from about 1 lime tree)', 2), /about 2 lime tree\)/);
  assert.match(scaleLine('1 cup syrup (about 1 cup more)', 2), /2 cups more\)/);
});
