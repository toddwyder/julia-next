// JUL-526, done line 4: a line that opens with a count and a bag, bunch, jar or packet says it beside
// the amount, and the size of one is never multiplied. Every line is invented.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { scaledReading } from './scaled-recipe.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';

const reading = (quantity: number, name: string, notes: string | null): Reading =>
  ({ version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit: null, name, notes }], steps: [] });

const row = (read: Reading, line: string, factor: number) => {
  const [said] = scaledReading(read, factor, 'written', line).ingredients;
  return [said.amount, said.name, said.notes].filter(Boolean).join(' | ');
};

test('the word the line opens with stands with the amount, and the size of one stays', () => {
  const cases: [string, Reading, string, string, string][] = [
    ['2 (12-oz) bags fresh chard', reading(2, 'chard', 'fresh, 12-ounce bags'), '1 bag | chard | fresh, 12-ounce', '2 bags | chard | fresh, 12-ounce', '4 bags | chard | fresh, 12-ounce'],
    ['1 (14-ounce) package firm tempeh', reading(1, 'tempeh', 'one 14-ounce package, firm'), '½ package | tempeh | 14-ounce, firm', '1 package | tempeh | 14-ounce, firm', '2 packages | tempeh | 14-ounce, firm'],
    ['1 bunch chard, stems removed', reading(1, 'chard', 'one bunch, stems removed'), '½ bunch | chard | stems removed', '1 bunch | chard | stems removed', '2 bunches | chard | stems removed'],
    ['1 packet (7 g) dried yeast', reading(1, 'dried yeast', 'one packet (7 g)'), '½ packet | dried yeast | (7 g)', '1 packet | dried yeast | (7 g)', '2 packets | dried yeast | (7 g)'],
    ['1 jar of lentils in brine (200g)', reading(1, 'lentils', '200 g jar in brine'), '½ jar | lentils | 200 g in brine', '1 jar | lentils | 200 g in brine', '2 jars | lentils | 200 g in brine'],
    ['2 bunches of curly cress', reading(2, 'cress', 'curly, in bunches'), '1 bunch | cress | curly', '2 bunches | cress | curly', '4 bunches | cress | curly'],
    ['1 jar (15 ounces) salsa, about 2 cups', reading(1, 'salsa', '15-ounce jar, approximately 2 cups'), '½ jar | salsa | 15-ounce, approximately 1 cup', '1 jar | salsa | 15-ounce, approximately 2 cups', '2 jars | salsa | 15-ounce, approximately 4 cups'],
    ['1 2 1/2-pound bag kale', reading(1, 'kale', '2 1/2-pound bag'), '½ bag | kale | 2 1/2-pound', '1 bag | kale | 2 1/2-pound', '2 bags | kale | 2 1/2-pound'],
    ['a bag of rocket', reading(1, 'rocket', null), '½ bag | rocket', '1 bag | rocket', '2 bags | rocket'],
    ['1 packet (7 grams or 2 1/2 teaspoons) dried yeast', reading(1, 'dried yeast', 'one packet (7 grams or 2 1/2 teaspoons)'), '½ packet | dried yeast | (7 grams or 2 1/2 teaspoons)', '1 packet | dried yeast | (7 grams or 2 1/2 teaspoons)', '2 packets | dried yeast | (7 grams or 2 1/2 teaspoons)'],
    ['1 8 1/2-ounce jar capers', reading(1, 'capers', 'jar, 8 1/2 ounces'), '½ jar | capers | 8 1/2 ounces', '1 jar | capers | 8 1/2 ounces', '2 jars | capers | 8 1/2 ounces'],
    ['2 200 g jars chickpeas', reading(2, 'chickpeas', '200 g jars'), '1 jar | chickpeas | 200 g', '2 jars | chickpeas | 200 g', '4 jars | chickpeas | 200 g'],
    ['1 (14 ounce) package smoked tofu', reading(1, 'smoked tofu', 'one 14 ounce/396 gram package'), '½ package | smoked tofu | 14 ounce/396 gram', '1 package | smoked tofu | 14 ounce/396 gram', '2 packages | smoked tofu | 14 ounce/396 gram'],
    ['1 bunch fresh mint, top leaves only', reading(1, 'mint', 'bunch of fresh mint, top leaves only'), '½ bunch | mint | fresh mint, top leaves only', '1 bunch | mint | fresh mint, top leaves only', '2 bunches | mint | fresh mint, top leaves only'],
    ['1 package (14 oz per package) seitan', reading(1, 'seitan', '14 oz per package'), '½ package | seitan | 14 oz', '1 package | seitan | 14 oz', '2 packages | seitan | 14 oz'],
    ['2 packages seitan, 14 oz a package', reading(2, 'seitan', '14 oz a package'), '1 package | seitan | 14 oz', '2 packages | seitan | 14 oz', '4 packages | seitan | 14 oz'],
    ['2 jars pesto', reading(2, 'pesto', '6 oz each jar'), '1 jar | pesto | 6 oz', '2 jars | pesto | 6 oz', '4 jars | pesto | 6 oz'],
    ['1 750-ml bottle red wine', reading(1, 'red wine', '750-ml bottle of Barolo'), '½ bottle | red wine | 750-ml Barolo', '1 bottle | red wine | 750-ml Barolo', '2 bottles | red wine | 750-ml Barolo'],
    ['1 (17-ounce) package puff pastry', reading(1, 'puff pastry', '17-ounce package of frozen sheets'), '½ package | puff pastry | 17-ounce frozen sheets', '1 package | puff pastry | 17-ounce frozen sheets', '2 packages | puff pastry | 17-ounce frozen sheets'],
    ['½ packet filo pastry', reading(0.5, 'filo pastry', 'half a packet of thick frozen filo'), '¼ packet | filo pastry | thick frozen filo', '½ packet | filo pastry | thick frozen filo', '1 packet | filo pastry | thick frozen filo'],
  ];
  for (const [line, read, ...expected] of cases) assert.deepEqual([0.5, 1, 2].map(factor => row(read, line, factor)), expected, line);
});

test('a word the line does not open with stays where it is', () => {
  assert.equal(row(reading(2, 'red pepper', 'from a jar'), '2 red peppers from a jar', 2), '4 | red peppers | from a jar');
  assert.match(row(reading(6, 'anchovy fillet', 'from 1 can'), '6 anchovy fillets (from 1 can)', 2), /^12 \| anchovy fillets \| /);
  assert.equal(row(reading(1, 'cabbage', 'leaves'), '1 cabbage, leaves', 1), '1 | cabbage | leaves');
});

test('a size given twice or written another way is still the size of one', () => {
  const cases: [string, number, string, string][] = [
    ['2 (14 oz / 400 g) cans tomatoes', 2, '14 oz / 400 g cans', '14 oz / 400 g'],
    ['2 (14-oz) packages tofu', 2, '14 oz / 396 g packages', '14 oz / 396 g'],
    ['2 14 oz (400 g) cans tomatoes', 2, '14 oz (400 g) cans', '14 oz (400 g)'],
    ['2 (14.5-oz) cans tomatoes', 2, '14 1/2 oz cans', '14 1/2 oz'],
    ['½ (14 oz / 400 g) can tomatoes', 0.5, 'half a 14 oz / 400 g can', '14 oz / 400 g'],
    ['½ (14-oz) package tofu', 0.5, 'half of a 14-oz package', '14-oz'],
    ['2 x 200 g jars chickpeas', 2, '2 x 200 g jars', '200 g'],
    ['2 × 200 g jars chickpeas', 2, '2 × 200 g jars', '200 g'],
    ['1 1-kg bag flour', 1, '1-kg bag', '1-kg'],
    ['2 1-liter bottles water', 2, '1-liter bottles', '1-liter'],
    ['2 12 fl oz cans beer', 2, '12 fl oz cans', '12 fl oz'],
    ['1 (14 oz) block tofu', 1, '14 oz block', '14 oz'],
    ['2 (8 oz) blocks cheese', 2, '8 oz blocks', '8 oz'],
    ['1 (1 lb) loaf bread', 1, '1 lb loaf', '1 lb'],
    ['1 2 lb head cauliflower', 1, '2 lb head', '2 lb'],
    ['1 25 g knob butter', 1, '25 g knob', '25 g'],
  ];
  for (const [line, quantity, notes, size] of cases) for (const factor of [0.5, 1, 2]) {
    const [said] = scaledReading(reading(quantity, 'thing', notes), factor, 'written', line).ingredients;
    assert.equal(said.notes, size, `${line} at ${factor}`);
  }
});

test('the size of one in brackets is still said in the reader\'s system', () => {
  const [said] = scaledReading(reading(1, 'tamarind', 'block (5 ounces)'), 2, 'metric', '1 block tamarind (5 ounces)').ingredients;
  assert.equal(said.notes, '(142 g)');
});

test('a weight beside a bunch or a knob is how much there is, unless it stands before the word or says each', () => {
  assert.equal(row(reading(2, 'butter', 'knobs (50 g)'), '2 knobs butter (50 g)', 2), '4 knobs | butter | (100 g)');
  assert.equal(row(reading(2, 'kale', 'bunches (8 oz each)'), '2 bunches kale (8 oz each)', 2), '4 bunches | kale | (8 oz each)');
});

test('half a packet with a weight after the word scales as before, as the line cannot say what it is of', () => {
  assert.equal(row(reading(0.5, 'yeast', 'half a packet (7 g)'), '½ packet (7 g) yeast', 2), '1 packet | yeast | (14 g)');
});

test('a total follows the servings, however its amount is written', () => {
  const total = (unit: string | null, notes: string) => scaledReading({ version: 1, ingredients: [{ id: 'i', line: 0, quantity: 3, unit, name: 'peas', notes }], steps: [] }, 2, 'written', '3 cans peas').ingredients[0].notes;
  assert.equal(total('can', '(about 4 1/2 cups)'), '(about 9 cups)');
  assert.equal(total('can', '(1 heaping cup)'), '(2 heaping cups)');
  assert.equal(total(null, '(1 heaping cup)'), '(2 heaping cups)');
  assert.equal(total(null, 'made with 4 rounded tsp bouillon powder or 2 stock cubes'), 'made with 8 rounded tsp bouillon powder or 4 stock cubes');
  // The size of one can is not a total.
  assert.equal(total('can', '(400 ml each)'), '(400 ml each)');
});

test('a filled measure with a second part keeps every part, and "each" before an amount is the size of one', () => {
  const total = (unit: string | null, notes: string, factor: number) => scaledReading({ version: 1, ingredients: [{ id: 'i', line: 0, quantity: 2, unit, name: 'peas', notes }], steps: [] }, factor, 'written', '2 cans peas').ingredients[0].notes;
  for (const unit of ['can', null]) {
    assert.equal(total(unit, '1 heaping cup 2 tbsp', 2), '2 heaping cups 4 tbsp');
    assert.equal(total(unit, '1 heaping cup 2 tbsp', 0.5), '½ heaping cup 1 tbsp');
    assert.equal(total(unit, 'or 1 rounded tbsp and 1 tsp', 2), 'or 2 rounded tbsp and 2 tsp');
    assert.equal(total(unit, '(each about 1 3/4 cups)', 2), '(each about 1 3/4 cups)');
    assert.equal(total(unit, '(each 1 heaping cup)', 0.5), '(each 1 heaping cup)');
  }
  assert.equal(row(reading(2, 'chickpeas', '2x 200 g jars'), '2x 200 g jars chickpeas', 2), '4 jars | chickpeas | 200 g');
});

test('a range, a thumb size and two sizes of pack stay as they were read', () => {
  const said = (quantity: number, name: string, notes: string, line: string) => row(reading(quantity, name, notes), line, 1);
  assert.equal(said(1, 'chard', '1 to 2 bunches', '1 to 2 bunches chard'), '1 | chard | 1 to 2 bunches');
  assert.equal(said(1, 'ginger', 'thumb size piece', '1 thumb size piece ginger'), '1 | ginger | thumb size piece');
  assert.equal(said(1, 'spinach', '10-ounce packages or 16-ounce bags', '1 10-ounce package spinach'), '1 | spinach | 10-ounce packages or 16-ounce bags');
});

test('a total in the note still follows the servings', () => {
  assert.equal(row(reading(3, 'cranberries', '12-ounce bags (2 1/4 pounds)'), '3 12-ounce bags cranberries', 2), '6 bags | cranberries | 12-ounce (4 lb 8 oz)');
});

test('the shopping list says the same, and the rows still join by the food alone', () => {
  const content = { kind: 'written' as const, ingredients: '1 bunch chard, stems removed', reading: reading(1, 'chard', 'one bunch, stems removed') };
  const [item] = itemsFromRecipe({ id: 'r', title: 'Recipe', content }, 2);
  assert.deepEqual([item.amount, item.name, item.unit], ['2 bunches', 'chard', '']);
});
