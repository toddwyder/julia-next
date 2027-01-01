// JUL-526: each made-up example of the card at half, the recipe's own size, one and a half and
// double, in all three unit views. The words are written here as a cook would say them.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { weightsIn } from './scale.ts';
import { scaledLines, scaledReading } from './scaled-recipe.ts';
import { madeSaid } from './servings.ts';

const SIZES = [0.5, 1, 1.5, 2];

// The figures a text holds; "1/2" is one, and so is a weight or volume in two parts, "4 lb 8 oz".
const figures = (text: string) => (text.replace(/\d+\/\d+/g, '½').replace(/([\d½]+) (lb|cup)( plus)? \d+ (oz|tablespoon)/g, '$1 $2')
  .match(/\d[\d,.]*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛]/g) ?? []).length;

/** Nothing written disappears: a figure may be multiplied or converted, never dropped. */
const whole = (line: string, said: string) => assert.ok(figures(said) >= figures(line), `"${line}" lost a figure: "${said}"`);

/** Amount, name and note of one row at each size. The recipes are US ones, so Imperial says what is written. */
function reads(line: string, quantity: number, unit: string | null, name: string, notes: string | null, written: string[], metric = written) {
  const reading: Reading = { version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name, notes }], steps: [] };
  for (const [system, expected] of [['written', written], ['metric', metric], ['imperial', written]] as const) {
    assert.deepEqual(SIZES.map(factor => {
      const [row] = scaledReading(reading, factor, system, line).ingredients;
      const said = [row.amount, row.name, row.notes].filter(Boolean).join(' | ');
      whole(line, said);
      return said;
    }), expected, `${line}, ${system}`);
  }
}

test('a counted thing below one is said to the quarter, and eggs stay whole', () => {
  reads('1/2 pineapple', 0.5, null, 'pineapple', null, ['¼ | pineapple', '½ | pineapple', '¾ | pineapple', '1 | pineapple']);
  reads('1/2 onion, sliced', 0.5, null, 'onion', 'sliced', ['¼ | onion | sliced', '½ | onion | sliced', '¾ | onion | sliced', '1 | onion | sliced']);
  reads('1/4 melon', 0.25, null, 'melon', null, ['¼ | melon', '¼ | melon', '½ | melon', '½ | melon']);
  reads('3 eggs', 3, null, 'egg', null, ['2 | eggs', '3 | eggs', '5 | eggs', '6 | eggs']);
});

test('a decimal from the reading is said in cups, spoons and ounces', () => {
  reads('1 cup plus 1 tablespoon plum juice', 1.063, 'cup', 'plum juice', null,
    ['½ cup + ½ tablespoon | plum juice', '1 cup + 1 tablespoon | plum juice', '1½ cups + 1½ tablespoons | plum juice', '2 cups + 2 tablespoons | plum juice'],
    ['126 ml | plum juice', '251 ml | plum juice', '377 ml | plum juice', '503 ml | plum juice']);
  reads('1/4 cup plus 1 tablespoon pear nectar', 0.3125, 'cup', 'pear nectar', null,
    ['2½ tablespoons | pear nectar', '¼ cup + 1 tablespoon | pear nectar', '¼ cup + 3½ tablespoons | pear nectar', '½ cup + 2 tablespoons | pear nectar'],
    ['37 ml | pear nectar', '74 ml | pear nectar', '111 ml | pear nectar', '148 ml | pear nectar']);
  reads('0.9375 ounce cheese', 0.9375, 'ounce', 'cheese', null,
    ['½ ounce | cheese', '1 ounce | cheese', '1½ ounces | cheese', '2 ounces | cheese'],
    ['13 g | cheese', '27 g | cheese', '40 g | cheese', '53 g | cheese']);
});

test('what a recipe makes is said in its own words, which no unit view changes', () => {
  const made = (words: string) => SIZES.map(factor => madeSaid(words, factor));
  assert.deepEqual(made('2 cups'), ['Makes 1 cup', 'Makes 2 cups', 'Makes 3 cups', 'Makes 4 cups']);
  assert.deepEqual(made('1 loaf'), ['Makes ½ loaf', 'Makes 1 loaf', 'Makes 1½ loaves', 'Makes 2 loaves']);
  assert.deepEqual(made('1 jar'), ['Makes ½ jar', 'Makes 1 jar', 'Makes 1½ jars', 'Makes 2 jars']);
});

test('a counting word stands with the amount, and a size is said in the view\'s units', () => {
  reads('1 bunch tarragon', 1, null, 'tarragon', 'bunch', ['½ bunch | tarragon', '1 bunch | tarragon', '1½ bunches | tarragon', '2 bunches | tarragon']);
  reads('1 knob ginger', 1, null, 'ginger', 'knob', ['½ knob | ginger', '1 knob | ginger', '1½ knobs | ginger', '2 knobs | ginger']);
  reads('1 jar pesto', 1, null, 'pesto', 'jar', ['½ jar | pesto', '1 jar | pesto', '1½ jars | pesto', '2 jars | pesto']);
  reads('1 handful mint', 1, null, 'mint', 'handful', ['½ handful | mint', '1 handful | mint', '1½ handfuls | mint', '2 handfuls | mint']);
  reads('1 14-ounce tin tomatoes', 1, null, 'tomato', '14-ounce tin',
    ['½ tin | tomatoes | 14-ounce', '1 tin | tomatoes | 14-ounce', '1½ tins | tomatoes | 14-ounce', '2 tins | tomatoes | 14-ounce'],
    ['½ tin | tomatoes | 397-g', '1 tin | tomatoes | 397-g', '1½ tins | tomatoes | 397-g', '2 tins | tomatoes | 397-g']);
});

test('fluid ounces stay a volume', () => {
  reads('8 fluid ounces plum juice', 8, 'ounce', 'plum juice', 'fluid ounces',
    ['4 fluid ounces | plum juice', '8 fluid ounces | plum juice', '12 fluid ounces | plum juice', '16 fluid ounces | plum juice'],
    ['118 ml | plum juice', '237 ml | plum juice', '355 ml | plum juice', '473 ml | plum juice']);
});

test('nothing is said twice', () => {
  reads('1 generous pinch saffron', 1, 'pinch', 'saffron', 'generous pinch',
    ['½ pinch | saffron | generous', '1 pinch | saffron | generous', '1½ pinches | saffron | generous', '2 pinches | saffron | generous']);
  reads('1 large lime', 1, null, 'lime', 'one large', ['½ | lime | large', '1 | lime | large', '1½ | limes | large', '2 | limes | large']);
  reads('1 cup plum juice, warm', 1, 'cup', 'plum juice', '1 cup, warm',
    ['½ cup | plum juice | warm', '1 cup | plum juice | warm', '1½ cups | plum juice | warm', '2 cups | plum juice | warm'],
    ['118 ml | plum juice | warm', '237 ml | plum juice | warm', '355 ml | plum juice | warm', '473 ml | plum juice | warm']);
});

test('the size of one beside a counted thing is said in the view\'s units, and never multiplied', () => {
  reads('2 chickens, 3 pound', 2, null, 'chicken', '3 pound',
    ['1 | chicken | 3 pound', '2 | chickens | 3 pound', '3 | chickens | 3 pound', '4 | chickens | 3 pound'],
    ['1 | chicken | 1,361 g', '2 | chickens | 1,361 g', '3 | chickens | 1,361 g', '4 | chickens | 1,361 g']);
  reads('2 chicken breasts, 8 ounces each', 2, null, 'chicken breast', '8 ounces each',
    ['1 | chicken breast | 8 ounces each', '2 | chicken breasts | 8 ounces each', '3 | chicken breasts | 8 ounces each', '4 | chicken breasts | 8 ounces each'],
    ['1 | chicken breast | 227 g each', '2 | chicken breasts | 227 g each', '3 | chicken breasts | 227 g each', '4 | chicken breasts | 227 g each']);
  reads('1 turkey, 14 to 16 pound', 1, null, 'turkey', '14 to 16 pound',
    ['½ | turkey | 14 to 16 pound', '1 | turkey | 14 to 16 pound', '1½ | turkeys | 14 to 16 pound', '2 | turkeys | 14 to 16 pound'],
    ['½ | turkey | 6,350 to 7,257 g', '1 | turkey | 6,350 to 7,257 g', '1½ | turkeys | 6,350 to 7,257 g', '2 | turkeys | 6,350 to 7,257 g']);
});

test('a note that already gives a weight in the view\'s units is left as it is', () => {
  for (const [note, system] of [['4 ounces; 112 g total', 'metric'], ['4 ounces; 112 g total', 'imperial'], ['6 oz/170 g', 'metric'], ['about 1½ lb / 700 g', 'imperial'], ['8-ounce; 225g', 'imperial']] as const) {
    assert.equal(weightsIn(note, system), note);
  }
});

/** The same line unread, at each size in one view. */
function unread(line: string, system: 'written' | 'metric' | 'imperial', expected: string[]) {
  assert.deepEqual(SIZES.map(factor => {
    const said = scaledLines(line, factor, system);
    whole(line, said);
    return said;
  }), expected, `${line}, ${system}, unread`);
}

/** A note that reads the same in all three views, or all but Metric, with its unread line. */
function kept(quantity: number, name: string, names: string, note: string, amounts: string[], metric?: { rows: string[]; lines: string[] }) {
  const line = `${quantity} ${quantity > 1 ? names : name}, ${note}`;
  const plain = ['written', 'metric', 'imperial'] as const;
  const row = (i: number) => `${amounts[i]} | ${amounts[i] === '½' || amounts[i] === '1' ? name : names}`;
  const written = [0, 1, 2, 3].map(i => `${row(i)} | ${note}`);
  reads(line, quantity, null, name, note, written, metric ? metric.rows.map((said, i) => `${row(i)} | ${said}`) : written);
  for (const system of plain) {
    const said = [0, 1, 2, 3].map(i => `${amounts[i]} ${row(i).split(' | ')[1]}, ${note}`);
    unread(line, system, system === 'metric' && metric ? metric.lines.map((other, i) => `${amounts[i]} ${row(i).split(' | ')[1]}, ${other}`) : said);
  }
}

test('a second amount beside a weight is never dropped, and the line keeps the recipe\'s words', () => {
  kept(1, 'chicken', 'chickens', '3 pound and 2 tablespoons butter', ['½', '1', '1½', '2']);
  kept(1, 'steak', 'steaks', '1 lb and 2 lb', ['½', '1', '1½', '2']);
  kept(1, 'turkey', 'turkeys', '1 kg 500 g', ['½', '1', '1½', '2']);
  kept(2, 'fish fillet', 'fish fillets', '200 g and 100 ml stock', ['1', '2', '3', '4']);
  // What follows "plus" is an amount of its own: it grows, and unread so does the weight before it.
  reads('1 duck, 4 lb plus 1 cup glaze', 1, null, 'duck', '4 lb plus 1 cup glaze',
    ['½ | duck | 2 lb plus ½ cup glaze', '1 | duck | 4 lb plus 1 cup glaze', '1½ | ducks | 6 lb plus 1½ cups glaze', '2 | ducks | 8 lb plus 2 cups glaze'],
    ['½ | duck | 907 g plus 118 ml glaze', '1 | duck | 4 lb plus 237 ml glaze', '1½ | ducks | 2,722 g plus 355 ml glaze', '2 | ducks | 3,629 g plus 473 ml glaze']);
  unread('1 duck, 4 lb plus 1 cup glaze', 'metric',
    ['½ duck, 907 g plus 118 ml glaze', '1 duck, 1,814 g plus 237 ml glaze', '1½ ducks, 2,722 g plus 355 ml glaze', '2 ducks, 3,629 g plus 473 ml glaze']);
  for (const system of ['written', 'imperial'] as const) unread('1 duck, 4 lb plus 1 cup glaze', system,
    ['½ duck, 2 lb plus ½ cup glaze', '1 duck, 4 lb plus 1 cup glaze', '1½ ducks, 6 lb plus 1½ cups glaze', '2 ducks, 8 lb plus 2 cups glaze']);
});

test('one weight in two parts is converted as one weight', () => {
  const written = ['½ | duck | 2 lb 4 oz', '1 | duck | 4 lb 8 oz', '1½ | ducks | 6 lb 12 oz', '2 | ducks | 9 lb'];
  reads('1 duck, 4 lb 8 oz', 1, null, 'duck', '4 lb 8 oz', written, ['½ | duck | 1,021 g', '1 | duck | 2,041 g', '1½ | ducks | 3,062 g', '2 | ducks | 4,082 g']);
  unread('1 duck, 4 lb 8 oz', 'metric', ['½ duck, 1,021 g', '1 duck, 2,041 g', '1½ ducks, 3,062 g', '2 ducks, 4,082 g']);
  for (const system of ['written', 'imperial'] as const) unread('1 duck, 4 lb 8 oz', system, ['½ duck, 2 lb 4 oz', '1 duck, 4 lb 8 oz', '1½ ducks, 6 lb 12 oz', '2 ducks, 9 lb']);
});

test('a numbered line that is no ingredient stays as written at every size and view', () => {
  for (const system of ['written', 'metric', 'imperial'] as const) unread('1. Roast 14 pound turkey', system, Array(4).fill('1. Roast 14 pound turkey'));
});

test('a metric size of one is said in ounces in Imperial', () => {
  const each = (size: string) => ['1 | pork chop', '2 | pork chops', '3 | pork chops', '4 | pork chops'].map(row => `${row} | ${size} each`);
  const line = '2 pork chops, 200 g each';
  const reading: Reading = { version: 1, ingredients: [{ id: 'i', line: 0, quantity: 2, unit: null, name: 'pork chop', notes: '200 g each' }], steps: [] };
  assert.deepEqual(SIZES.map(factor => {
    const [row] = scaledReading(reading, factor, 'imperial', line).ingredients;
    return [row.amount, row.name, row.notes].join(' | ');
  }), each('7 oz'));
});
