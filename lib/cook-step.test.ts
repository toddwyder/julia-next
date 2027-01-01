import assert from 'node:assert/strict';
import test from 'node:test';
import { scaledCookStep } from './scaled-recipe.ts';

type Line = [line: string, quantity: number | null, unit: string | null, name: string];

/** The step as cook mode shows it, "[amount]" before a name or "{amount}" after it, and the list under it. */
function cooked(step: string, lines: Line[], factor = 1, system: 'written' | 'imperial' | 'metric' = 'written', earlier: string[] = [], unused: Line[] = []) {
  const all = [...lines, ...unused];
  const reading = {
    version: 1 as const,
    ingredients: all.map(([, quantity, unit, name], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null })),
    steps: [{ line: earlier.length, uses: lines.map((_, line) => ({ ingredientId: `i${line}`, share: 1 })) }],
  };
  const content = { ingredients: all.map(([line]) => line).join('\n'), steps: [...earlier, step].join('\n'), reading };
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

const BUTTER: Line = ['½ cup butter', 0.5, 'cup', 'butter'];
const YOGURT: Line = ['1 cup yogurt', 1, 'cup', 'yogurt'];
const GARLIC: Line = ['4 cloves garlic', 4, 'clove', 'garlic'];
const HONEY: Line = ['3 tbsp honey', 3, 'tablespoon', 'honey'];
const ALMONDS: Line = ['1 cup almonds', 1, 'cup', 'almond'];
const TAHINI: Line = ['¼ cup tahini', 0.25, 'cup', 'tahini'];

const OPENINGS: [string, Line[], string][] = [
  ['Meanwhile, for the butter sauce, melt the butter.', [BUTTER], 'Meanwhile, for the butter sauce, melt [½ cup]butter.'],
  ['Meanwhile, for the warm butter sauce, melt the butter.', [BUTTER], 'Meanwhile, for the warm butter sauce, melt [½ cup]butter.'],
  ['Next, for the yogurt sauce, mix the yogurt with the garlic.', [YOGURT, GARLIC], 'Next, for the yogurt sauce, mix [1 cup]yogurt with [4 cloves]garlic.'],
  ['To serve, for the honey syrup, warm the honey.', [HONEY], 'To serve, for the honey syrup, warm [3 tablespoons]honey.'],
  ['Meanwhile, for the garlic yogurt, mix the garlic into the yogurt.', [YOGURT, GARLIC], 'Meanwhile, for the garlic yogurt, mix [4 cloves]garlic into [1 cup]yogurt.'],
  ['When ready, for the toasted almond butter, blend the almonds.', [ALMONDS], 'When ready, for the toasted almond butter, blend [1 cup]almonds.'],
  ['While the squash roasts, for the butter sauce: melt the butter.', [BUTTER], 'While the squash roasts, for the butter sauce: melt [½ cup]butter.'],
  ['Meanwhile, for the butter sauce in a small pan, melt the butter.', [BUTTER], 'Meanwhile, for the butter sauce in a small pan, melt [½ cup]butter.'],
  ['Start with the tahini sauce: whisk the tahini.', [TAHINI], 'Start with the tahini sauce: whisk [¼ cup]tahini.'],
  ['In the meantime, for the honey glaze, warm the honey.', [HONEY], 'In the meantime, for the honey glaze, warm [3 tablespoons]honey.'],
  ['Meanwhile, make the tahini sauce: whisk the tahini.', [TAHINI], 'Meanwhile, make the tahini sauce: whisk [¼ cup]tahini.'],
  ['For the almonds, toast the almonds.', [ALMONDS], 'For the almonds, toast [1 cup]almonds.'],
];
for (const [step, lines, shows] of OPENINGS) {
  test(`a thing is named after a short opening too: ${step}`, () => assert.equal(words(step, lines), shows));
}

test('a reason after a comma takes no amount off an ingredient the step names once', () => {
  const beef: Line = ['1 lb beef', 1, 'pound', 'beef'];
  assert.equal(words('After browning, for the roasted carrots, drizzle with honey.', [CARROTS, HONEY]),
    'After browning, for the roasted carrots{4}, drizzle with [3 tablespoons]honey.');
  assert.equal(words('Heat a wide skillet, for the ground beef, over medium-high heat.', [beef]),
    'Heat a wide skillet, for [1 pound]ground beef, over medium-high heat.');
  assert.equal(words('Turn down the heat, for the garlic burns easily, and stir.', [GARLIC]),
    'Turn down the heat, for [4 cloves]garlic burns easily, and stir.');
  assert.equal(words('Add the garlic, for the butter needs it.', [GARLIC, BUTTER]), 'Add [4 cloves]garlic, for [½ cup]butter needs it.');
  assert.equal(words('Season, for the almonds are bland, and toast the almonds.', [ALMONDS]), 'Season, for the almonds are bland, and toast [1 cup]almonds.');
  assert.equal(words('Start with the butter, then melt the rest of the butter.', [BUTTER]), 'Start with [½ cup]butter, then melt the rest of the butter.');
});

const SEEDS: Line = ['¼ cup sesame seeds', 0.25, 'cup', 'sesame seed'];
const RICE: Line = ['1 cup rice', 1, 'cup', 'rice'];
const TOFU: Line = ['1 package tofu', 1, 'package', 'tofu'];

test('a thing made of all the ingredients takes no amount, which stays in the list', () => {
  for (const [step, line, amount] of [
    ['For the yogurt, whizz up all the ingredients for the dill yogurt.', YOGURT, '1 cup'],
    ['For the yogurt, later on, shake up all of the ingredients.', YOGURT, '1 cup'],
    ['To prepare the sesame seeds, tip all of the ingredients into a skillet.', SEEDS, '¼ cup'],
    ['For the rice, put the ingredients in a pot.', RICE, '1 cup'],
    ['To make the rice, measure out all ingredients.', RICE, '1 cup'],
    // The name ends what the ingredients are for where the step goes on to say what to do with them.
    ['For the yogurt, place all the ingredients for the mint yogurt in a bowl.', YOGURT, '1 cup'],
    ['To make the rice, stir the ingredients for the lime rice with a fork.', RICE, '1 cup'],
  ] as [string, Line, string][]) assert.deepEqual(cooked(step, [line]), { words: step, listed: [amount] });
});

test('an ingredient the cook handles keeps its amount', () => {
  for (const [step, shows] of [
    ['To make the rice, rinse it and boil.', 'To make [1 cup]rice, rinse it and boil.'],
    ['For the rice, rinse it, then mix all the ingredients.', 'For [1 cup]rice, rinse it, then mix all the ingredients.'],
    ['For the rice, rinse it. Mix all the ingredients.', 'For [1 cup]rice, rinse it. Mix all the ingredients.'],
    ['For the rice, boil it and toss with all the other ingredients.', 'For [1 cup]rice, boil it and toss with all the other ingredients.'],
    ['For the rice, boil it and toss with the rest of the ingredients.', 'For [1 cup]rice, boil it and toss with the rest of the ingredients.'],
    ['For the rice, boil it while you whisk all the ingredients for the glaze.', 'For [1 cup]rice, boil it while you whisk all the ingredients for the glaze.'],
    ['For the rice, boil it and measure the ingredients for the glaze.', 'For [1 cup]rice, boil it and measure the ingredients for the glaze.'],
  ]) assert.equal(words(step!, [RICE]), shows);
});

test('what a made thing is for is no place its amount stands, where the step names it again', () => {
  assert.equal(words('Make the soak for the smoked tofu, then lay the cubed tofu in a dish.', [TOFU]),
    'Make the soak for the smoked tofu, then lay the cubed tofu{1 package} in a dish.');
  assert.equal(words('Make a well for the butter and drop it in.', [BUTTER]), 'Make a well for [½ cup]butter and drop it in.');
});

test('an amount stands where its ingredient is named by itself, not inside another one\u2019s longer name', () => {
  const fennel: Line = ['2 cups fennel', 2, 'cup', 'fennel'];
  const other: Line = ['1 cup wild fennel fronds', 1, 'cup', 'wild fennel fronds'];
  const beside = (step: string) => cooked(step, [fennel], 1, 'written', [], [other]).words;
  assert.equal(beside('Blitz the wild fennel, fennel and dill.'), 'Blitz the wild fennel, [2 cups]fennel and dill.');
  // Named by itself only in a later sentence, or never, it stays.
  assert.equal(beside('Blitz the wild fennel and dill. Serve the fennel.'), 'Blitz the wild fennel{2 cups} and dill. Serve the fennel.');
  assert.equal(beside('Blitz the wild fennel finely.'), 'Blitz the wild fennel{2 cups} finely.');
  // A mention that only says how things stand is not where it is added.
  assert.equal(beside('Blitz the wild fennel, stirring until the fennel is smooth.'), 'Blitz the wild fennel{2 cups}, stirring until the fennel is smooth.');
});

test('a name joined by a hyphen to another word is another thing, and takes no amount there', () => {
  const malt: Line = ['2 tbsp malt', 2, 'tablespoon', 'malt'];
  for (const dash of ['-', '‑', '–']) {
    assert.deepEqual(cooked(`Pour in the malt${dash}milk.`, [malt]), { words: `Pour in the malt${dash}milk.`, listed: ['2 tablespoons'] });
  }
  assert.equal(words('Pour in the malt-milk, then spoon over more malt.', [malt]), 'Pour in the malt-milk, then spoon over more malt{2 tablespoons}.');
  assert.equal(words('Pour in the malt-extract.', [['2 tbsp malt-extract', 2, 'tablespoon', 'malt-extract']]), 'Pour in [2 tablespoons]malt-extract.');
});

test('a moved amount does not land right after a hyphenated word', () => {
  const paste: Line = ['2 tbsp sweet plum paste', 2, 'tablespoon', 'sweet plum paste'];
  assert.equal(words('Add the plum-lime paste, then the plum paste.', [paste]), 'Add the plum-lime paste, then [2 tablespoons]plum paste.');
});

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
  const egg: Line = ['1 egg', 1, null, 'egg'];
  assert.equal(words('Make an egg wash with a hand-beaten egg.', [egg]), 'Make an egg wash with a hand-beaten egg.');
  // An amount that was never on a thing stays where it is.
  assert.equal(words('Toast until the seeds are brown.', [seeds]), 'Toast until [1 cup]seeds are brown.');
});

test('another bottled sauce or paste in the recipe takes no amount away', () => {
  const beside = (step: string, line: Line, other: Line) => cooked(step, [line], 1, 'written', [], [other]).words;
  assert.equal(beside('Swirl in the Sriracha sauce.', ['1 tbsp sriracha', 1, 'tablespoon', 'sriracha'], ['2 tbsp soy sauce', 2, 'tablespoon', 'soy sauce']),
    'Swirl in [1 tablespoon]Sriracha sauce.');
  assert.equal(beside('Add the hoisin sauce.', ['2 tbsp hoisin', 2, 'tablespoon', 'hoisin'], ['1 tbsp fish sauce', 1, 'tablespoon', 'fish sauce']),
    'Add [2 tablespoons]hoisin sauce.');
  assert.equal(beside('Whisk in the miso paste until dissolved.', ['2 tbsp miso', 2, 'tablespoon', 'miso'], ['1 tbsp tomato paste', 1, 'tablespoon', 'tomato paste']),
    'Whisk in the miso paste{2 tablespoons} until dissolved.');
  assert.equal(beside('Spread the toast with garlic butter.', ['4 cloves garlic', 4, 'clove', 'garlic'], ['2 tbsp unsalted butter', 2, 'tablespoon', 'unsalted butter']),
    'Spread the toast with garlic butter.');
  assert.equal(beside('Spread the toast with garlic butter.', ['4 cloves garlic', 4, 'clove', 'garlic'], ['2 tbsp vegan butter', 2, 'tablespoon', 'vegan butter']),
    'Spread the toast with garlic butter.');
});

const JUICE: Line = ['2 tbsp lemon juice', 2, 'tablespoon', 'lemon juice'];
const AFTER_THE_NAME: [string, Line[], string][] = [
  ['Make the tahini sauce in a small bowl: whisk the tahini and lemon juice.', [TAHINI, JUICE],
    'Make the tahini sauce in a small bowl: whisk [¼ cup]tahini and [2 tablespoons]lemon juice.'],
  ['Make the tomato sauce in a large pot: simmer the tomatoes.', [['2 lb tomatoes', 2, 'pound', 'tomato']],
    'Make the tomato sauce in a large pot: simmer [2 pounds]tomatoes.'],
  ['Make the tahini sauce and set aside. In a bowl, whisk the tahini.', [TAHINI], 'Make the tahini sauce and set aside. In a bowl, whisk [¼ cup]tahini.'],
  ['Make the sauce with the tahini.', [TAHINI], 'Make the sauce with [¼ cup]tahini.'],
];
for (const [step, lines, shows] of AFTER_THE_NAME) {
  test(`what is made keeps its name before more words: ${step}`, () => assert.equal(words(step, lines), shows));
}

test('a syrup, marinade, stock, dip or batter the recipe makes is a thing of its own', () => {
  const made = (thing: string, step: string, line: Line) => words(step, [line], [`To make the ${thing}, stir everything together.`]);
  const honey: Line = ['½ cup honey', 0.5, 'cup', 'honey'];
  const garlic: Line = ['4 cloves garlic', 4, 'clove', 'garlic'];
  for (const [thing, step, line] of [
    ['honey syrup', 'Pour the honey syrup over the warm cake.', honey],
    ['garlic marinade', 'Brush the chicken with the garlic marinade.', garlic],
    ['mushroom stock', 'Ladle the mushroom stock over the rice.', ['1 lb mushrooms', 1, 'pound', 'mushroom']],
    ['honey dip', 'Serve the apples beside the honey dip.', honey],
    ['beer batter', 'Lower the fish into the beer batter.', ['1 cup beer', 1, 'cup', 'beer']],
  ] as [string, string, Line][]) assert.equal(made(thing, step, line), step);
  assert.equal(made('honey syrup', 'Drizzle with maple syrup.', ['2 tbsp maple syrup', 2, 'tablespoon', 'maple syrup']), 'Drizzle with [2 tablespoons]maple syrup.');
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

// Ordinary wording, which a comparison over saved recipes shows only where they happen to use it: every
// amount stands on its ingredient, and each line reads as it did before these rules. An amount moved off
// an opening is not put inside "well-mixed", "thin-sliced" or "lemon-scented", and is listed under the
// step. "farm-[4]fresh" splits a word, which these rules neither made nor mend.
const OIL: Line = ['2 tbsp olive oil', 2, 'tablespoon', 'olive oil'];
const FLOUR: Line = ['1 cup flour', 1, 'cup', 'flour'];
const SUGAR: Line = ['½ cup sugar', 0.5, 'cup', 'sugar'];
const CHOCOLATE: Line = ['6 oz chocolate', 6, 'ounce', 'chocolate'];
const CHICKEN: Line = ['2 lb chicken', 2, 'pound', 'chicken'];
const SOY: Line = ['3 tbsp soy sauce', 3, 'tablespoon', 'soy sauce'];
const MILK: Line = ['1 cup milk', 1, 'cup', 'milk'];
const STOCK: Line = ['2 cups stock', 2, 'cup', 'stock'];
const THYME: Line = ['2 tsp thyme', 2, 'teaspoon', 'thyme'];
const RICE_CUP: Line = ['1 cup rice', 1, 'cup', 'rice'];
const EVERYDAY: [string, Line[], string][] = [
  ['For the garlic butter, beat the room-temperature butter with the garlic.', [BUTTER, GARLIC], 'For the garlic butter, beat [½ cup]room-temperature butter with [4 cloves]garlic.'],
  ['For the chocolate glaze, melt the semi-sweet chocolate.', [CHOCOLATE], 'For the chocolate glaze, melt [6 ounces]semi-sweet chocolate.'],
  ['For the yogurt sauce, whisk the full-fat yogurt with the garlic.', [YOGURT, GARLIC], 'For the yogurt sauce, whisk the full-fat yogurt{1 cup} with [4 cloves]garlic.'],
  ['For the olive oil dressing, whisk the extra-virgin olive oil with the honey.', [OIL, HONEY], 'For the olive oil dressing, whisk the extra-virgin olive oil{2 tablespoons} with [3 tablespoons]honey.'],
  ['For the soy sauce glaze, whisk the low-sodium soy sauce with the honey.', [SOY, HONEY], 'For the soy sauce glaze, whisk the low-sodium soy sauce{3 tablespoons} with [3 tablespoons]honey.'],
  ['For the flour mixture, whisk the all-purpose flour with the sugar.', [FLOUR, SUGAR], 'For the flour mixture, whisk the all-purpose flour{1 cup} with [½ cup]sugar.'],
  ['For the chicken marinade, coat the bone-in chicken with the yogurt.', [CHICKEN, YOGURT], 'For the chicken marinade, coat the bone-in chicken{2 pounds} with [1 cup]yogurt.'],
  ['For the rice, rinse the short-grain rice.', [RICE_CUP], 'For the rice, rinse the short-grain rice{1 cup}.'],
  ['For the garlic butter, beat the good-quality butter until pale.', [BUTTER, GARLIC], 'For the garlic butter, beat the good-quality butter{½ cup} until pale.'],
  ['For the honey syrup, warm the raw wild-flower honey.', [HONEY], 'For the honey syrup, warm the raw wild-flower [3 tablespoons]honey.'],
  ['For the almond butter, blend the oven-dry almonds.', [ALMONDS], 'For the almond butter, blend the oven-dry almonds{1 cup}.'],
  ['For the tahini sauce, stir the well-mixed tahini.', [TAHINI], 'For the tahini sauce, stir the well-mixed tahini.'],
  ['For the chicken stock, warm the store-bought stock.', [STOCK], 'For the chicken stock, warm the store-bought stock{2 cups}.'],
  ['For the milk glaze, heat the full-cream milk.', [MILK], 'For the milk glaze, heat the full-cream milk{1 cup}.'],
  ['For the onion relish, fry the thin-sliced onion.', [ONION], 'For the onion relish, fry the thin-sliced onion.'],
  ['For the carrot salad, grate the farm-fresh carrots.', [CARROTS], 'For the carrot salad, grate the farm-[4]fresh carrots.'],
  ['For the thyme oil, strip the lemon-scented thyme.', [THYME], 'For the thyme oil, strip the lemon-scented thyme.'],
  ['For the cream cheese filling, beat the full-fat cream cheese.', [CREAM_CHEESE], 'For the cream cheese filling, beat the full-fat cream cheese{8 ounces}.'],
  ['For the sugar syrup, dissolve the fine-grain sugar.', [SUGAR], 'For the sugar syrup, dissolve the fine-grain sugar{½ cup}.'],
  ['For the garlic butter, beat the butter with the garlic.', [BUTTER, GARLIC], 'For the garlic butter, beat [½ cup]butter with [4 cloves]garlic.'],
  ['For the garlic yogurt, grate the garlic into the yogurt.', [YOGURT, GARLIC], 'For the garlic yogurt, grate [4 cloves]garlic into [1 cup]yogurt.'],
  ['For the honey butter, mash the butter and honey together.', [BUTTER, HONEY], 'For the honey butter, mash [½ cup]butter and [3 tablespoons]honey together.'],
  ['To make the chocolate sauce, melt the chocolate with the milk.', [CHOCOLATE, MILK], 'To make the chocolate sauce, melt [6 ounces]chocolate with [1 cup]milk.'],
  ['Add the melted butter, then whisk until the butter is smooth.', [BUTTER], 'Add [½ cup]melted butter, then whisk until the butter is smooth.'],
  ['Add the unsalted butter, stirring the butter to melt.', [BUTTER], 'Add [½ cup]unsalted butter, stirring the butter to melt.'],
  ['Pour in the whole milk, then whisk the milk until frothy.', [MILK], 'Pour in [1 cup]whole milk, then whisk the milk until frothy.'],
  ['For the garlic, mince it while you combine the ingredients for the garlic sauce.', [GARLIC], 'For [4 cloves]garlic, mince it while you combine the ingredients for the garlic sauce.'],
  ['For the rice, rinse it while you whisk the ingredients for the rice vinegar dressing.', [RICE_CUP], 'For [1 cup]rice, rinse it while you whisk the ingredients for the rice vinegar dressing.'],
  ['For the rice, rinse it and stir in the ingredients from the bowl.', [RICE_CUP], 'For [1 cup]rice, rinse it and stir in the ingredients from the bowl.'],
  ['For the chicken, pat it dry and rub with the ingredients listed above.', [CHICKEN], 'For [2 pounds]chicken, pat it dry and rub with the ingredients listed above.'],
];
const everyday = (step: string, lines: Line[]) => {
  // The recipe also lists the longer lines that "melted butter" and "whole milk" are part of.
  const other: Line[] = [['2 tbsp melted butter', 2, 'tablespoon', 'melted butter'], ['2 tbsp unsalted butter', 2, 'tablespoon', 'unsalted butter'], ['2 tbsp whole milk powder', 2, 'tablespoon', 'whole milk powder']];
  return cooked(step, lines, 1, 'written', [], /(?:melted|unsalted) butter|whole milk/.test(step) ? other : []).words;
};
for (const [step, lines, shows] of EVERYDAY) {
  test(`ordinary wording keeps its amounts: ${step}`, () => assert.equal(everyday(step, lines), shows));
}

test('a long unbroken word does not stall the step', { timeout: 5_000 }, () => {
  const start = performance.now();
  cooked(`Make the soak for the ${'a'.repeat(400)} 123`, [BUTTER]);
  assert.ok(performance.now() - start < 1_000);
});

const WATER: Line = ['4 tbsp water', 4, 'tablespoon', 'water'];
const PASTE: Line = ['2 tbsp miso', 2, 'tablespoon', 'miso'];
const DRESSING: Line = ['3 tbsp dressing', 3, 'tablespoon', 'dressing'];
const CHESTNUTS: Line = ['1 cup water chestnuts', 1, 'cup', 'water chestnuts'];
const VESSELS: [string, Line[], string][] = [
  ['Bring a pot of water to a boil. Whisk the miso with water.', [WATER, PASTE], 'Bring a pot of water to a boil. Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Bring a large pot of lightly salted water to a boil. Whisk the miso with water.', [WATER, PASTE], 'Bring a large pot of lightly salted water to a boil. Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Fill a saucepan full of cold water. Whisk the miso with water.', [WATER, PASTE], 'Fill a saucepan full of cold water. Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Set out a bowl filled with iced water. Whisk the miso with water.', [WATER, PASTE], 'Set out a bowl filled with iced water. Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Fill a pan with water and bring it to a boil. Whisk water into the glaze.', [WATER], 'Fill a pan with water and bring it to a boil. Whisk [4 tablespoons]water into the glaze.'],
  ['Bring the water to a boil in a pot. Whisk water into the glaze.', [WATER], 'Bring the water to a boil in a pot. Whisk [4 tablespoons]water into the glaze.'],
  ['Bring a pot of water to a boil. Salt the water and add the noodles. Whisk the miso with water.', [WATER, PASTE], 'Bring a pot of water to a boil. Salt the water and add the noodles. Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Bring a pot of water to a boil. Salt water well. Whisk the miso with hot water.', [WATER, PASTE], 'Bring a pot of water to a boil. Salt water well. Whisk [2 tablespoons]miso with [4 tablespoons]hot water.'],
  ['Bring a pot of water to a boil for steaming. In another bowl, whisk the water into the batter.', [WATER], 'Bring a pot of water to a boil for steaming. In another bowl, whisk [4 tablespoons]water into the batter.'],
  ['Whisk the water into the batter. Bring a pot of water to a boil for steaming.', [WATER], 'Whisk [4 tablespoons]water into the batter. Bring a pot of water to a boil for steaming.'],
  ['Set out a bowl of water chestnuts. Whisk the water into the batter.', [CHESTNUTS, WATER], 'Set out a bowl of [1 cup]water chestnuts. Whisk [4 tablespoons]water into the batter.'],
  // With nowhere better in the step, the amount stays where it was: the vessel may hold the measured water.
  ['Bring a saucepan of cold water to a simmer, then add the rice.', [WATER], 'Bring a saucepan of [4 tablespoons]cold water to a simmer, then add the rice.'],
  ['Bring a large pot of salted water to a boil.', [WATER], 'Bring a large pot of [4 tablespoons]salted water to a boil.'],
  ['Bring a pot of water to a boil, add the noodles and lift them from the water.', [WATER], 'Bring a pot of [4 tablespoons]water to a boil, add the noodles and lift them from the water.'],
  ['Bring a pot of water to a boil. Loosen with a splash of water.', [WATER], 'Bring a pot of [4 tablespoons]water to a boil. Loosen with a splash of water.'],
  ['Bring a pot of water to a boil. Add more water if it runs dry.', [WATER], 'Bring a pot of [4 tablespoons]water to a boil. Add more water if it runs dry.'],
  // With no vessel of water, "the water" is the measured one.
  ['Whisk the miso with the water.', [WATER, PASTE], 'Whisk [2 tablespoons]miso with [4 tablespoons]water.'],
  ['Serve with a bowl of the dressing.', [DRESSING], 'Serve with a bowl of [3 tablespoons]dressing.'],
  ['Heat a pan of oil.', [['2 tbsp oil', 2, 'tablespoon', 'oil']], 'Heat a pan of [2 tablespoons]oil.'],
  ['Set a bowl of water chestnuts on the table.', [CHESTNUTS], 'Set a bowl of [1 cup]water chestnuts on the table.'],
];
for (const [step, lines, shows] of VESSELS) {
  test(`the water of a vessel gives its amount to where water is added: ${step}`, () => assert.equal(words(step, lines), shows));
}

/** The first step of a recipe as cook mode shows it, where the reading gives the water to the steps `given`. */
function first(steps: string[], given: number[] | null, lines: Line[] = [WATER]) {
  const reading = given && {
    version: 1 as const,
    ingredients: lines.map(([, quantity, unit, name], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null })),
    steps: given.map(line => ({ line, uses: lines.map((_, i) => ({ ingredientId: `i${i}`, share: 1 })) })),
  };
  const content = { ingredients: lines.map(([line]) => line).join('\n'), steps: steps.join('\n'), reading: reading ?? undefined };
  return scaledCookStep(content, { id: 'written-0', instruction: steps[0] }, 1, 'written').pieces
    .map(p => p.after ? `${p.text ?? ''}{${p.amount}}` : (p.amount ? `[${p.amount}]` : '') + (p.text ?? '')).join('');
}
const POT = 'Bring a large pot of water to a boil.';
const ON_POT = 'Bring a large pot of [4 tablespoons]water to a boil.';
const OTHER_STEPS: [string, string[], number[] | null, string][] = [
  ['the water is whisked in later', [POT, 'Cook the noodles.', 'Whisk the water into the glaze.'], [0, 2], POT],
  ['a later step takes all the other ingredients', [POT, 'Toss all the other ingredients together.'], [0, 1], POT],
  ['with no reading the amount stays', [POT, 'Stir the miso and water together.'], null, 'Bring a large pot of [4 tbsp]water to a boil.'],
  ['no other step has it: the pot may hold the measured water', ['Bring a saucepan of cold water to a simmer, then add the rice.', 'Cover and cook.'], [0], 'Bring a saucepan of [4 tablespoons]cold water to a simmer, then add the rice.'],
  ['another step only names other water', [POT, 'Loosen with a splash of water.'], [0], ON_POT],
  ['another pot is no better place', [POT, 'Bring another pot of water to a boil.'], [0, 1], ON_POT],
  ['water chestnuts are not water', [POT, 'Slice the water chestnuts.'], [0], ON_POT],
];
for (const [what, steps, given, shows] of OTHER_STEPS) {
  test(`a pot of water, and the other steps: ${what}`, () => assert.equal(first(steps, given), shows));
}
