import assert from 'node:assert/strict';
import test from 'node:test';
import { scaledCookStep } from './scaled-recipe.ts';

type Line = [line: string, quantity: number | null, unit: string | null, name: string];

/** The step as cook mode shows it, "[amount]" before a name or "{amount}" after it, and the list under it. */
function cooked(step: string, lines: Line[], factor = 1, system: 'written' | 'imperial' | 'metric' = 'written', earlier: string[] = []) {
  const reading = {
    version: 1 as const,
    ingredients: lines.map(([, quantity, unit, name], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null })),
    steps: [{ line: earlier.length, uses: lines.map((_, line) => ({ ingredientId: `i${line}`, share: 1 })) }],
  };
  const content = { ingredients: lines.map(([line]) => line).join('\n'), steps: [...earlier, step].join('\n'), reading };
  const { pieces, rows } = scaledCookStep(content, { id: `written-${earlier.length}`, instruction: step }, factor, system);
  return {
    words: pieces.map(p => p.after ? `${p.text ?? ''}{${p.amount}}` : (p.amount ? `[${p.amount}]` : '') + (p.text ?? '')).join(''),
    listed: rows!.map(row => row.amount),
  };
}
const words = (step: string, lines: Line[], earlier?: string[]) => cooked(step, lines, 1, 'written', earlier).words;

const LEMON: Line = ['2 tbsp lemon juice', 2, 'tablespoon', 'lemon juice'];
const CREAM_CHEESE: Line = ['8 oz cream cheese', 8, 'ounce', 'cream cheese'];
const ONION: Line = ['1 onion', 1, null, 'onion'];
const SUMAC: Line = ['2 tsp sumac', 2, 'teaspoon', 'sumac'];
const TURMERIC: Line = ['1 tsp turmeric', 1, 'teaspoon', 'turmeric'];
const HORSERADISH: Line = ['3 tbsp horseradish', 3, 'tablespoon', 'horseradish'];
const CARROTS: Line = ['4 carrots', 4, null, 'carrot'];

const ROWS: [string, Line[], string][] = [
  ['To make the lemon dressing, whisk the lemon juice with the oil.', [['1 lemon', 1, null, 'lemon']], 'To make the lemon dressing, whisk the lemon juice{1} with the oil.'],
  ['For the herbed cream cheese, beat the cream cheese until soft.', [CREAM_CHEESE], 'For the herbed cream cheese, beat [8 ounces]cream cheese until soft.'],
  ['For sumac onions, toss the onions with the sumac.', [ONION, SUMAC], 'For sumac onions, toss [1]onion with [2 teaspoons]sumac.'],
  ['To make the citrus-turmeric dressing, whisk the turmeric in.', [TURMERIC], 'To make the citrus-turmeric dressing, whisk [1 teaspoon]turmeric in.'],
  ['Stir the horseradish cream into the beets.', [HORSERADISH], 'Stir the horseradish cream into the beets.'],
  ['For the carrots, place the carrots in a pan.', [CARROTS], 'For the carrots, place [4]carrots in a pan.'],
];
for (const [step, lines, shows] of ROWS) {
  test(`an amount stands on the ingredient, not on what is made: ${step}`, () => assert.equal(words(step, lines), shows));
}

test('sauce, butter and their like make another thing only where the recipe shows the thing', () => {
  const cheese: Line = ['½ lb cheese', 0.5, 'pound', 'cheese'];
  const garlic: Line = ['4 cloves garlic', 4, 'clove', 'garlic'];
  const butter: Line = ['2 tbsp butter', 2, 'tablespoon', 'butter'];
  assert.equal(words('Pour cheese sauce over the leeks.', [cheese], ['Make the cheese sauce.']), 'Pour cheese sauce over the leeks.');
  assert.equal(words('Spread the toast with garlic butter.', [garlic, butter]), 'Spread the toast with garlic butter.');
  const sriracha: Line = ['1 tbsp sriracha', 1, 'tablespoon', 'sriracha'];
  assert.equal(words('Swirl in the Sriracha sauce.', [sriracha]), 'Swirl in [1 tablespoon]Sriracha sauce.');
  assert.equal(words('Splash in the soy sauce.', [['2 tbsp soy sauce', 2, 'tablespoon', 'soy sauce']]), 'Splash in [2 tablespoons]soy sauce.');
});

test('the only mention being in the thing, the amount is listed under the step and not in its words', () => {
  assert.deepEqual(cooked('Blend every one of the ingredients for tahini sauce.', [['⅓ cup tahini', 1 / 3, 'cup', 'tahini']]),
    { words: 'Blend every one of the ingredients for tahini sauce.', listed: ['⅓ cup'] });
});

test('a moved amount does not land where nothing is added, until or when something is so', () => {
  const seeds: Line = ['1 cup seeds', 1, 'cup', 'seeds'];
  for (const word of ['until', 'when', 'once', 'as']) {
    const step = `Make the seeds topping and bake ${word} the seeds are brown.`;
    assert.deepEqual(cooked(step, [seeds]), { words: step, listed: ['1 cup'] });
  }
  assert.equal(words('Make the seed topping: bake until the seeds are brown, then crush the seeds.', [['1 cup seed', 1, 'cup', 'seed']]),
    'Make the seed topping: bake until the seeds are brown, then crush [1 cup]seeds.');
  // An amount that was never on a thing stays where it is.
  assert.equal(words('Toast until the seeds are brown.', [seeds]), 'Toast until [1 cup]seeds are brown.');
});

test('an ingredient keeps its amount where the step names it alone', () => {
  assert.equal(words('For the carrots, peel and slice.', [CARROTS]), 'For [4]carrots, peel and slice.');
  assert.equal(words('Beat the cream cheese until soft.', [CREAM_CHEESE]), 'Beat [8 ounces]cream cheese until soft.');
  assert.equal(words('Add the lemon juice.', [LEMON]), 'Add [2 tablespoons]lemon juice.');
});

test('the amount stands in the same place at half, at double, in imperial and in metric', () => {
  const place = (factor: number, system: 'written' | 'imperial' | 'metric') =>
    cooked('For the herbed cream cheese, beat the cream cheese until soft.', [CREAM_CHEESE], factor, system).words.replace(/\[[^\]]*\]/, '[]');
  for (const [factor, system] of [[0.5, 'written'], [2, 'written'], [1, 'imperial'], [1, 'metric']] as const) {
    assert.equal(place(factor, system), 'For the herbed cream cheese, beat []cream cheese until soft.', `${factor} ${system}`);
  }
});
