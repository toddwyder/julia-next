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
