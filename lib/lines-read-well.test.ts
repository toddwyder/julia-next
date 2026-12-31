// JUL-526: a cook who halves or doubles a recipe reads amounts that are right and say what a
// person would say. Every line here is invented.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { scaleLine } from './scale.ts';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';
import { madeSaid } from './servings.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';
import { combine } from './shopping/list.ts';
import type { System } from './units.ts';

const reading = (quantity: number | null, unit: string | null, name: string, notes: string | null = null): Reading =>
  ({ version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name, notes }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] });

/** A row as the recipe page says it. */
const row = (read: Reading, factor: number, line: string, system: System = 'written') => {
  const [said] = scaledReading(read, factor, system, line).ingredients;
  return [said.amount, said.name, said.notes].filter(Boolean).join(' | ');
};
/** The same at half, original and double. */
const sizes = (read: Reading, line = '') => [0.5, 1, 2].map(factor => row(read, factor, line));
const lines = (line: string) => [0.5, 1, 2].map(factor => scaleLine(line, factor));

test('a counted thing that is halved shows half, or the nearest quarter, never the same amount', () => {
  assert.deepEqual(sizes(reading(0.5, null, 'pineapple')), ['¼ | pineapple', '½ | pineapple', '1 | pineapple']);
  assert.deepEqual(lines('1/2 pineapple, cubed'), ['¼ pineapple, cubed', '1/2 pineapple, cubed', '1 pineapple, cubed']);
  assert.deepEqual(lines('1 1/2 sticks butter'), ['¾ stick butter', '1 1/2 sticks butter', '3 sticks butter']);
  assert.equal(scaleLine('1/2 head red lettuce', 0.5), '¼ head red lettuce');
  assert.equal(scaleLine('1/2 ounce yeast', 0.5), '¼ ounce yeast');
  // Never nothing: the smallest a cook can measure.
  assert.equal(scaleLine('1/4 onion', 0.5), '¼ onion');
  assert.equal(scaleLine('1/2 onion', 0.25), '¼ onion');
  // Eggs stay whole, as decided on 30 December.
  assert.deepEqual(lines('1 egg'), ['1 egg', '1 egg', '2 eggs']);
});

test('half of an eighth of a teaspoon is a pinch', () => {
  assert.deepEqual(sizes(reading(0.125, 'teaspoon', 'sumac')), ['a pinch of | sumac', '⅛ teaspoon | sumac', '¼ teaspoon | sumac']);
  assert.equal(scaleLine('1/8 teaspoon sumac', 0.5), 'a pinch of sumac');
  assert.equal(scaleLine('1/8 to 1/4 teaspoon sumac', 0.5), 'a pinch to ⅛ teaspoon sumac');
});

test('a plus-amount shows as cups and spoons at its own size, in cook mode too', () => {
  const flour = reading(1.0625, 'cup', 'rye flour');
  assert.deepEqual(sizes(flour), ['½ cup + ½ tablespoon | rye flour', '1 cup + 1 tablespoon | rye flour', '2 cups + 2 tablespoons | rye flour']);
  assert.equal(row(reading(0.3125, 'cup', 'walnut oil'), 1, ''), '¼ cup + 1 tablespoon | walnut oil');
  assert.equal(row(flour, 1, '', 'imperial'), '1 cup + 1 tablespoon | rye flour');
  const step = { id: 'written-0', instruction: 'Add the rye flour.' };
  const { pieces } = scaledCookStep({ ingredients: '1 cup plus 1 tablespoon rye flour', steps: step.instruction, reading: flour }, step, 1);
  assert.deepEqual(pieces.flatMap(piece => piece.amount ?? []), ['1 cup + 1 tablespoon']);
});

test('an ordinary amount at its own size stays as it is today', () => {
  assert.equal(row(reading(5, 'tablespoon', 'oil'), 1, ''), '5 tablespoons | oil');
  assert.equal(row(reading(0.333, 'cup', 'oil'), 1, ''), '⅓ cup | oil');
  assert.equal(row(reading(0.25, 'cup', 'oil'), 1, ''), '¼ cup | oil');
  assert.equal(row(reading(1.1, 'kg', 'flour'), 1, ''), '1.1 kg | flour');
  // Two thirds written short is still two thirds.
  assert.equal(row(reading(0.66, 'cup', 'oil'), 1, ''), '⅔ cup | oil');
});

test('a counting word left in the note stands with the amount', () => {
  assert.deepEqual(sizes(reading(1, null, 'tarragon', 'bunch')), ['½ bunch | tarragon', '1 bunch | tarragon', '2 bunches | tarragon']);
  assert.deepEqual(sizes(reading(1, null, 'pesto', 'jar')), ['½ jar | pesto', '1 jar | pesto', '2 jars | pesto']);
  assert.deepEqual(sizes(reading(1, null, 'rye bread', 'loaf, sliced')), ['½ loaf | rye bread | sliced', '1 loaf | rye bread | sliced', '2 loaves | rye bread | sliced']);
  assert.equal(row(reading(1, null, 'turmeric', '2.5-inch knob, peeled'), 2, ''), '2 knobs | turmeric | 2.5-inch, peeled');
  assert.equal(row(reading(1, null, 'horseradish', 'chunk'), 2, ''), '2 chunks | horseradish');
  assert.equal(row(reading(2, null, 'tomato', '14-ounce cans'), 2, ''), '4 cans | tomato | 14-ounce');
  assert.equal(row(reading(1, null, 'mace', 'pinch, ground'), 2, ''), '2 pinches | mace | ground');
  assert.equal(row(reading(1, null, 'tomato', '1 can'), 2, ''), '2 cans | tomato');
  const step = { id: 'written-0', instruction: 'Chop the tarragon.' };
  const { pieces } = scaledCookStep({ ingredients: '1 bunch tarragon', steps: step.instruction, reading: reading(1, null, 'tarragon', 'bunch') }, step, 1);
  assert.deepEqual(pieces.flatMap(piece => piece.amount ?? []), ['1 bunch']);
});

test('the rest of the note grows as it did with the counting word still in it', () => {
  assert.deepEqual(sizes(reading(1, null, 'salsa', '15-ounce jar, approximately 2 cups')),
    ['½ jar | salsa | 15-ounce, approximately 1 cup', '1 jar | salsa | 15-ounce, approximately 2 cups', '2 jars | salsa | 15-ounce, approximately 4 cups']);
  assert.equal(row(reading(1, null, 'tofu', '1 block, 14–16 ounces'), 0.5, ''), '½ block | tofu | 7–8 ounces');
  assert.equal(row(reading(1, null, 'white bean', '400 g jar, drained'), 2, ''), '2 jars | white bean | 400 g, drained');
});

test('a counting word stays in the note where the amount is already measured, or the note counts something else', () => {
  assert.equal(row(reading(28, 'ounce', 'tomato', '1 can'), 1, ''), '28 ounces | tomato | 1 can');
  assert.equal(row(reading(2, null, 'lemon', '1 jar'), 1, ''), '2 | lemons | 1 jar');
  assert.equal(row(reading(1, null, 'crouton', 'from 1 loaf'), 1, ''), '1 | crouton | from 1 loaf');
});

test('a recipe without a reading says the counting word in the plural too', () => {
  assert.deepEqual(lines('1 handful tarragon'), ['½ handful tarragon', '1 handful tarragon', '2 handfuls tarragon']);
  assert.equal(scaleLine('1 jar pesto', 2), '2 jars pesto');
  // A size before a bracket is not the thing counted.
  assert.equal(scaleLine('1 large (about 2 cups) turnip', 2), '2 large (about 4 cups) turnip');
  assert.equal(scaleLine('1 medium (about 1 cup) garlic head', 2), '2 medium (about 2 cups) garlic heads');
});

test('fluid ounces stay a volume at every size and in Metric', () => {
  const juice = reading(8, 'ounce', 'plum juice', 'fluid ounces');
  assert.deepEqual(sizes(juice), ['4 fluid ounces | plum juice', '8 fluid ounces | plum juice', '16 fluid ounces | plum juice']);
  assert.deepEqual([0.5, 1, 2].map(factor => row(juice, factor, '', 'metric')), ['118 ml | plum juice', '237 ml | plum juice', '473 ml | plum juice']);
  // Where only the line says so.
  assert.equal(row(reading(12, 'ounce', 'stock'), 2, '12 fl oz stock'), '24 fluid ounces | stock');
  // A weight stays a weight.
  assert.equal(row(reading(8, 'ounce', 'cheese', '1 cup'), 2, '8 ounces (1 cup) cheese'), '1 pound | cheese | 2 cups');
});

test('a reading that has "fluid ounce" as the unit says more than one in the plural', () => {
  assert.deepEqual(sizes(reading(8, 'fluid ounce', 'plum juice')), ['4 fluid ounces | plum juice', '8 fluid ounces | plum juice', '16 fluid ounces | plum juice']);
  assert.equal(row(reading(1, 'fluid ounce', 'rum'), 1, ''), '1 fluid ounce | rum');
});

test('a counted food is plural where the recipe\'s own line writes it so', () => {
  const radish = reading(2, null, 'radish', 'bunches');
  assert.equal(row(radish, 1, '2 bunches radishes'), '2 bunches | radishes');
  assert.equal(row(reading(1, null, 'white bean', 'jar'), 0.5, '1 jar white beans'), '½ jar | white beans');
  assert.equal(row(reading(1, 'handful', 'basil leaf'), 1, '1 handful basil leaves'), '1 handful | basil leaves');
  // Where the line writes no plural, the name stays.
  assert.equal(row(reading(1, null, 'dill', 'bunch'), 2, '1 bunch dill'), '2 bunches | dill');
  assert.equal(row(reading(1, null, 'salsa', 'jar'), 2, '1 jar salsa'), '2 jars | salsa');
  // Without a counting word the name is said as before.
  assert.equal(row(reading(1, 'cup', 'walnut'), 1, '1 cup walnuts'), '1 cup | walnut');
  const step = { id: 'written-0', instruction: 'Slice the radish.' };
  const content = { ingredients: '2 bunches radishes', steps: step.instruction, reading: radish };
  assert.deepEqual(scaledCookStep(content, step, 2).rows!.map(said => `${said.amount} ${said.name}`), ['4 bunches radishes']);
  assert.deepEqual(itemsFromRecipe({ id: 'r', title: 'Recipe', content: { kind: 'written', ...content } }, 1).map(item => `${item.amount} ${item.name}`), ['2 bunches radishes']);
});

test('words the amount already says are not said again', () => {
  assert.deepEqual(sizes(reading(1, 'pinch', 'saffron', 'generous pinch')), ['½ pinch | saffron | generous', '1 pinch | saffron | generous', '2 pinches | saffron | generous']);
  assert.equal(row(reading(2, null, 'spinach', 'large handfuls'), 1, ''), '2 handfuls | spinach | large');
  assert.equal(row(reading(1, null, 'lime', 'one large'), 2, ''), '2 | limes | large');
  assert.equal(row(reading(1, null, 'pie shell', 'one recipe'), 2, ''), '2 | pie shells');
  assert.equal(row(reading(1, 'cup', 'milk', '1 cup, warm'), 2, ''), '2 cups | milk | warm');
  assert.equal(row(reading(2, null, 'lime', 'one for juice'), 1, ''), '2 | limes | one for juice');
});

test('a weight said in the singular after a count above one is the size of each, and stays', () => {
  assert.equal(row(reading(2, null, 'chicken', '3 pound'), 2, ''), '4 | chickens | 3 pound');
  assert.equal(scaleLine('2 chickens, 3 pound', 2), '4 chickens, 3 pound');
  assert.equal(scaleLine('4 mushroom caps (14 ounce total)', 2), '8 mushroom caps (1 lb 12 oz total)');
  // One pound and under, a short unit and a plural say nothing of the kind: they keep growing.
  assert.equal(row(reading(4, null, 'onion', '1 pound'), 2, ''), '8 | onions | 2 pounds');
  assert.equal(row(reading(2, null, 'leek', '1/2 pound'), 2, ''), '4 | leeks | 1 pound');
  assert.equal(row(reading(2, null, 'leek', '2 lb'), 2, ''), '4 | leeks | 4 lb');
  assert.equal(row(reading(4, null, 'potato', 'about 2 pounds'), 2, ''), '8 | potatoes | about 4 pounds');
});

test('a lone "white" is an egg white, and stays whole', () => {
  assert.equal(row(reading(2, null, 'egg yolk', 'plus 1 white'), 0.5, ''), '1 | egg yolk | plus 1 white');
  assert.equal(scaleLine('2 egg yolks plus 1 white', 0.5), '1 egg yolk plus 1 white');
});

test('the second half of "2 lb 2 oz" does not stray into the note', () => {
  const potato = reading(2, 'pound', 'potato', '2 oz/1kg');
  assert.equal(row(potato, 1, '2 lb 2 oz/1kg potatoes'), '2 lb 2 oz | potato | 1kg');
  assert.equal(row(potato, 2, '2 lb 2 oz/1kg potatoes'), '4 lb 4 oz | potato | 2kg');
});

test('what a recipe makes is said in its own words, at every size', () => {
  const said = (words: string) => [0.5, 1, 2].map(factor => madeSaid(words, factor));
  assert.deepEqual(said('2 cups'), ['Makes 1 cup', 'Makes 2 cups', 'Makes 4 cups']);
  assert.deepEqual(said('1 loaf'), ['Makes ½ loaf', 'Makes 1 loaf', 'Makes 2 loaves']);
  // A loaf cannot go below 1 with minus, as today; Half reaches it.
  assert.equal(madeSaid('2 loaves', 0.5), 'Makes 1 loaf');
  assert.deepEqual(said('Makes 1 jar'), ['Makes ½ jar', 'Makes 1 jar', 'Makes 2 jars']);
  assert.deepEqual(said('about 2 cups of sauce'), ['Makes about 1 cup of sauce', 'Makes about 2 cups of sauce', 'Makes about 4 cups of sauce']);
  // A word that is its own plural stays as the recipe wrote it.
  assert.equal(madeSaid('24 crostini', 2), 'Makes 48 crostini');
  // Servings and people are said as servings, and so is anything longer than one phrase.
  for (const words of ['4 servings', 'about 4 servings', 'Serves 4', '4', '6 people', '8 to 10 slices', '1 loaf (8 slices)', '2 dozen', '1 9-inch pie', ''])
    assert.equal(madeSaid(words, 2), null, words);
});

test('the shopping list says what the recipe page says, and the same rows join as before', () => {
  const add = (read: Reading, ingredients: string, factor = 1) => itemsFromRecipe({ id: 'r', title: 'Recipe', content: { kind: 'written', ingredients, reading: read } }, factor, 'written')
    .map(item => ({ ...item, id: `${item.amount}`, done: false, createdAt: '' }));
  const list = (...items: ReturnType<typeof add>) => combine(items.map((item, i) => ({ ...item, id: String(i) }))).map(line => `${line.amount} | ${line.name}`);
  const bunch = () => add(reading(1, null, 'cilantro', 'bunch'), '1 bunch cilantro');
  assert.deepEqual(list(...bunch()), ['1 bunch | cilantro']);
  assert.deepEqual(list(...bunch(), ...bunch()), ['2 bunches | cilantro']);
  // "1 cilantro" put on before this change joins it, as it did.
  const before = { ...bunch()[0], amount: '1' };
  assert.deepEqual(list(before, ...bunch()), ['2 | cilantros']);
  // A can's size does not move into the name, which would make a row of its own.
  assert.deepEqual(list(...add(reading(1, null, 'tomato', '14-ounce can'), '1 14-ounce can tomato', 2)), ['2 cans | tomato']);
  assert.deepEqual(list(...add(reading(8, 'ounce', 'plum juice', 'fluid ounces'), '8 fluid ounces plum juice', 2)), ['16 fluid ounces | plum juice']);
  // At the recipe's own size too.
  assert.deepEqual(list(...add(reading(8, 'ounce', 'plum juice', 'fluid ounces'), '8 fluid ounces plum juice')), ['8 fluid ounces | plum juice']);
  assert.deepEqual(list(...add(reading(2, 'pound', 'potato', '2 oz/1kg'), '2 lb 2 oz/1kg potatoes')), ['2 lb 2 oz | potato']);
  assert.deepEqual(list(...add(reading(0.125, 'teaspoon', 'sumac'), '1/8 teaspoon sumac', 0.5)), ['a pinch of | sumac']);
});

test('a size with a fraction keeps its whole number beside a counting word', () => {
  const knob = (size: string) => row(reading(1, null, 'ginger', `${size} knob, peeled`), 2, '');
  for (const size of ['1 1/2-inch', '1 ½-inch', '1½-inch', '1-1/2-inch', '1 1/2 inch', '2 1/2-inch', '1.5-inch']) {
    assert.equal(knob(size), `2 knobs | ginger | ${size}, peeled`);
  }
  assert.equal(row(reading(1, null, 'cabbage', '2 1/2-pound head'), 1, ''), '1 head | cabbage | 2 1/2-pound');
  assert.equal(row(reading(2, null, 'cabbage', '2 1/2-pound heads'), 1, ''), '2 heads | cabbage | 2 1/2-pound');
  // A whole number before a size is the count.
  assert.equal(row(reading(1, null, 'tomato', '1 14-ounce can'), 2, ''), '2 cans | tomato | 14-ounce');
});

test('the word and the number come from the same rounded amount', () => {
  const tarragon = reading(1, null, 'tarragon', 'bunch');
  assert.equal(row(tarragon, 1.2, ''), '1 bunch | tarragon');
  assert.equal(row(tarragon, 1.5, ''), '1½ bunches | tarragon');
  assert.equal(row(tarragon, 0.75, ''), '¾ bunch | tarragon');
  assert.equal(row(reading(1, 'cup', 'oil'), 1.001, ''), '1 cup | oil');
  assert.equal(row(reading(1, 'clove', 'garlic'), 1.2, ''), '1 clove | garlic');
  assert.equal(row(reading(1, null, 'lemon'), 1.2, ''), '1 | lemon');
  assert.equal(scaleLine('1 jar pesto', 1.2), '1 jar pesto');
  // A note that counts pieces and a jar is odd, and still shows.
  assert.match(row(reading(1, null, 'ginger', 'pieces, jar'), 2, ''), /^2 pieces jars \| ginger/);
  // Two recipes' worth that the list says as one is one.
  const items = [0, 1].flatMap(id => itemsFromRecipe({ id: `r${id}`, title: 'R', content: { kind: 'written', ingredients: '1 lemon', reading: reading(1, null, 'lemon') } }, 0.6)
    .map(item => ({ ...item, id: `${id}`, done: false, createdAt: '2026-12-31T00:00:00.000Z' })));
  assert.deepEqual(combine(items).map(line => `${line.amount} | ${line.name}`), ['1 | lemon']);
});

test('a counting word further along a line agrees with its own number', () => {
  assert.equal(scaleLine('1/2 cup onion (from 1 bunch), divided', 2), '1 cup onion (from 2 bunches), divided');
  assert.equal(scaleLine('1/2 cup onion, from 1 bunch', 2), '1 cup onion, from 2 bunches');
  // A word that says what kind of thing follows stays.
  assert.equal(scaleLine('1 cup batter, for 1 loaf pan', 2), '2 cups batter, for 1 loaf pan');
});

test('a pinch says "of" once, and not before a comma or nothing', () => {
  assert.equal(scaleLine('1/8 teaspoon of cayenne pepper', 0.5), 'a pinch of cayenne pepper');
  assert.equal(scaleLine('1/8 teaspoon, divided, salt', 0.5), 'a pinch, divided, salt');
  assert.equal(scaleLine('1/8 teaspoon each salt and pepper', 0.5), 'a pinch each salt and pepper');
  assert.equal(scaleLine('salt, 1/8 teaspoon', 0.5), 'salt, 1/8 teaspoon');
  assert.equal(row(reading(0.125, 'teaspoon', 'cayenne', 'plus 1/8 teaspoon'), 0.5, ''), 'a pinch of | cayenne | plus a pinch');
});

test('the comma in a thousand does not split a note', () => {
  const cabbage = reading(1, null, 'cabbage', '2 1/2-pound head');
  const potatoes = reading(1, null, 'potato', '3-pound bag');
  for (const factor of [1, 2]) {
    assert.equal(row(cabbage, factor, '1 2 1/2-pound head cabbage', 'metric'), `${factor} head${factor > 1 ? 's' : ''} | cabbage | 1,134-g`);
    assert.equal(row(potatoes, factor, '1 3-pound bag potatoes', 'metric'), `${factor} bag${factor > 1 ? 's' : ''} | potatoes | 1,361-g`);
  }
  // Written with its comma, the size is one figure from the start, and other commas still split.
  assert.equal(row(reading(1, null, 'flour', '1,000 g bag, sifted'), 2, ''), '2 bags | flour | 1,000 g, sifted');
  assert.equal(row(reading(1, null, 'stock', 'jar, 1,500 ml'), 1, ''), '1 jar | stock | 1,500 ml');
  assert.equal(row(reading(1, null, 'kale', 'bunch,100 g'), 1, ''), '1 bunch | kale | 100 g');
});
