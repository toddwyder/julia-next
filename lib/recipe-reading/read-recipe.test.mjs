import test from 'node:test';
import assert from 'node:assert/strict';

import { fromStoredRecipe, readingAmounts, writtenCookStep, cookableSteps } from '../recipe-display.js';
import { recipeRecord } from '../recipe-record.js';
import { readRecipe } from './read-recipe.js';
import { linesOf, parseReading } from './shape.js';
import { BANANA_RECIPE, SAMPLE_ANSWER, SAMPLE_RECIPE, standInModel, TOFFEE_RECIPE } from './stand-in.js';
import { flagsFor, numbersIn } from './validate.js';

const at = '2026-12-26T00:00:00.000Z';
const answering = reply => async () => structuredClone(reply);
const changed = change => { const reply = structuredClone(SAMPLE_ANSWER); change(reply); return reply; };
const read = reply => readRecipe(SAMPLE_RECIPE, answering(reply));
const shown = recipe => {
  const { content } = fromStoredRecipe(recipe);
  return cookableSteps(content).map(step => writtenCookStep(content, step));
};
const flour = step => step.rows.find(row => row.name === 'flour');
const says = step => step.pieces.map(piece => piece.text ?? (piece.after ? ` (${piece.amount})` : `${piece.amount} `)).join('');

test('lemon shortbread: the mixing step shows the whole flour, dusting and "add more" show none, and each amount sits beside its ingredient as a recipe writes it', async () => {
  const { reading, flags } = await readRecipe(SAMPLE_RECIPE, standInModel);
  assert.deepEqual(flags, []);
  const kept = recipeRecord('r1', { ...SAMPLE_RECIPE, reading }, at);
  const steps = shown(kept);
  assert.equal(flour(steps[1]).amount, '2 cups');
  for (const step of [steps[2], steps[3]]) assert.deepEqual(flour(step), { ingredientId: 'i4', name: 'flour', notes: null, amount: '' });
  assert.deepEqual([steps[0], steps[4]].map(step => step.rows.find(row => row.name === 'sugar').amount), ['¼ cup', '¼ cup']);
  assert.deepEqual(steps.map(says), [
    'Beat 1 cup butter with half the sugar (¼ cup) until pale.',
    'Mix in 2 teaspoons lemon zest, then stir in 2 cups flour and ¼ teaspoon salt to make a soft dough.',
    'Lightly dust the surface with flour and roll the dough out.',
    'Add more flour if the dough is sticky.',
    'Cut into fingers, scatter the rest of the sugar (¼ cup) over the top and bake until pale gold.',
  ]);
  assert.deepEqual(cookableSteps(fromStoredRecipe(kept).content).map(step => step.instruction), SAMPLE_RECIPE.steps.split('\n'));
  assert.equal(kept.steps, SAMPLE_RECIPE.steps);
});

test('without a reading the same recipe is cooked as before, the old matcher putting "2 cups" on the dusting step', () => {
  const [, , dusting] = shown(recipeRecord('r1', SAMPLE_RECIPE, at));
  assert.ok(dusting.pieces.some(piece => piece.amount === '2 cups'));
});

test('an either/or ingredient is listed beside the step, and both are listed beside the step', async () => {
  for (const recipe of [SAMPLE_RECIPE, BANANA_RECIPE]) {
    const { reading, flags } = await readRecipe(recipe, standInModel);
    assert.deepEqual(flags, []);
    const { content } = fromStoredRecipe(recipeRecord('r1', { ...recipe, reading }, at));
    assert.deepEqual(cookableSteps(content).map(step => step.instruction), recipe.steps.split('\n'));
  }
  const { reading } = await readRecipe(BANANA_RECIPE, standInModel);
  assert.deepEqual(readingAmounts(reading).steps.get('written-0'), [
    { ingredientId: 'i2', name: 'banana', notes: 'mashed', amount: '1' },
    { ingredientId: 'i3', name: 'sour cream', notes: 'or yogurt', amount: '⅓ cup' },
  ]);
  // Without a reading the old matcher writes amounts into the middle of the sentence.
  const [first] = shown(recipeRecord('r1', BANANA_RECIPE, at));
  assert.ok(first.pieces.some(piece => piece.amount));
});

test('an ingredient a step gives no amount for does not take the amount of another with the same last word', () => {
  const text = { ingredients: '1 cup flour\nrice flour', steps: 'Toss the rice flour with the flour.' };
  const reading = {
    version: 1,
    ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: null }, { id: 'i2', line: 1, quantity: null, unit: null, name: 'rice flour', notes: null }],
    steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 1 }, { ingredientId: 'i2', share: null }] }],
  };
  const [step] = shown(recipeRecord('r1', { title: 'Flours', ...text, reading }, at));
  assert.equal(says(step), 'Toss the rice flour with 1 cup flour.');
});

// One step of a one-ingredient recipe, with the share the reading gives it.
const cooked = (instruction, { line = '2 cups flour', share = 1, notes = null, name = 'flour' } = {}) => {
  const text = { ingredients: line, steps: instruction };
  const reading = {
    version: 1,
    ingredients: [{ id: 'i1', line: 0, quantity: 2, unit: 'cup', name, notes }],
    steps: [{ line: 0, uses: [{ ingredientId: 'i1', share }] }],
  };
  return says(shown(recipeRecord('r1', { title: 'One', ...text, reading }, at))[0]);
};

test('with a reading the amount goes in front, on the first mention only', () => {
  assert.equal(cooked('Whisk the flour, then sift the flour again.'), 'Whisk 2 cups flour, then sift the flour again.');
});

test('with a reading, a share below the whole, "divided" or "plus" and a part word put the amount after', () => {
  assert.equal(cooked('Add the flour.', { share: 0.5 }), 'Add the flour (1 cup).');
  assert.equal(cooked('Add the flour.', { notes: 'divided' }), 'Add the flour (2 cups).');
  assert.equal(cooked('Add the flour.', { notes: 'plus more for dusting' }), 'Add the flour (2 cups).');
  assert.equal(cooked('Add the lemon juice.', { line: '2 cups lemon', name: 'lemon' }), 'Add the lemon juice (2 cups).');
});

test('with a reading, a step that gives no share, or already gives an amount, is left as written', () => {
  assert.equal(cooked('Dust with the flour.', { share: null }), 'Dust with the flour.');
  assert.equal(cooked('Add ½ cup flour.'), 'Add ½ cup flour.');
});

test('with a reading the amount goes before every word of the mention that the step uses', async () => {
  const { reading } = await readRecipe(TOFFEE_RECIPE, standInModel);
  assert.deepEqual(shown(recipeRecord('r1', { ...TOFFEE_RECIPE, reading }, at)).map(says), [
    'Beat 6 tablespoons butter and ⅓ cup brown sugar on medium-high speed.',
    'Whisk 1 cup all-purpose flour with 1 teaspoon baking soda.',
    'Pour in 2 tablespoons olive oil.',
  ]);
  // The reading's name lacks a word of the line that the step uses.
  assert.equal(cooked('Add the brown sugar.', { line: '2 cups packed brown sugar', name: 'sugar' }), 'Add 2 cups brown sugar.');
  assert.equal(cooked('Add the brown sugar.', { line: '2 cups dark brown sugar', name: 'dark brown sugar' }), 'Add 2 cups brown sugar.');
});

test('a stated half shows half the amount', async () => {
  const text = { ingredients: '2 cups flour', steps: 'Add half the flour.\nWork in the rest.' };
  const use = share => [{ ingredientId: 'i1', share }];
  const { reading, flags } = await readRecipe(text, answering({
    ingredients: [{ id: 'i1', line: 0, quantity: 2, unit: 'cup', name: 'flour', notes: null }],
    steps: [{ line: 0, uses: use(0.5) }, { line: 1, uses: use(0.5) }],
  }));
  assert.deepEqual(flags, []);
  assert.deepEqual([...readingAmounts(reading).steps.values()].map(([row]) => row.amount), ['1 cup', '1 cup']);
});

test('an invented amount is flagged on its line and left as the AI said it', async () => {
  const { reading, flags } = await read(changed(reply => { reply.ingredients[3].quantity = 3; }));
  assert.deepEqual(flags, [{ list: 'ingredients', line: 3, text: 'The amount 3 is not written in this line.' }]);
  assert.equal(reading.ingredients[3].quantity, 3);
});

test('a number the AI passed over, a missing name and a name with a number are flagged', async () => {
  const { flags } = await read(changed(reply => {
    reply.ingredients[1].quantity = null;
    reply.ingredients[2].name = ' ';
    reply.ingredients[4].name = '00 salt';
  }));
  assert.deepEqual(flags.map(({ line, text }) => [line, text]), [
    [1, 'This line has a number, but no amount was read.'],
    [2, 'No ingredient name was read.'],
    [4, 'The name has a number in it.'],
  ]);
});

test('shares that add up to one and a half are flagged on every step that gives one', async () => {
  const { flags } = await read(changed(reply => { reply.steps[2].uses[0].share = 0.5; }));
  assert.deepEqual(flags, [1, 2].map(line => ({ list: 'steps', line, text: 'Together the steps use more flour than the recipe lists.' })));
});

test('a structurally broken answer gives no reading at all, and the recipe still keeps as its words', async () => {
  const broken = {
    'not an object': 'not JSON',
    'nothing': null,
    'an ingredient line missing': changed(reply => reply.ingredients.pop()),
    'an extra step': changed(reply => reply.steps.push({ line: 5, uses: [] })),
    'lines out of order': changed(reply => reply.ingredients.reverse()),
    'a line number that is wrong': changed(reply => { reply.steps[4].line = 9; }),
    'a repeated id': changed(reply => { reply.ingredients[1].id = 'i1'; }),
    'an unknown id': changed(reply => { reply.steps[0].uses[0].ingredientId = 'i9'; }),
    'a share above all': changed(reply => { reply.steps[0].uses[0].share = 2; }),
    'a share of nothing': changed(reply => { reply.steps[0].uses[0].share = 0; }),
    'a quantity in words': changed(reply => { reply.ingredients[0].quantity = 'one'; }),
    'a quantity of nothing': changed(reply => { reply.ingredients[0].quantity = 0; }),
    'no uses list': changed(reply => { delete reply.steps[0].uses; }),
    'a name that is not text': changed(reply => { reply.ingredients[0].name = 4; }),
  };
  for (const [why, reply] of Object.entries(broken)) {
    await assert.rejects(read(reply), { message: 'The AI answer did not match the recipe' }, why);
  }
  const kept = recipeRecord('r1', SAMPLE_RECIPE, at);
  assert.ok(!('reading' in kept));
});

test('a reading keeps only its own fields, and words the step cannot carry are dropped', () => {
  const reading = parseReading({
    version: 1, extra: 'x',
    ...changed(reply => { reply.steps[0].text = 'Reworded by the AI'; reply.ingredients[0].unit = ' '; }),
  }, SAMPLE_RECIPE.ingredients, SAMPLE_RECIPE.steps);
  assert.deepEqual(Object.keys(reading), ['version', 'ingredients', 'steps']);
  assert.deepEqual(Object.keys(reading.steps[0]), ['line', 'uses']);
  assert.equal(reading.ingredients[0].unit, null);
});

test('blank lines keep their place, so a reading answers by the line it came from', async () => {
  const text = { ingredients: '\n1 egg\n', steps: 'Crack it.\n\nFry it.' };
  assert.deepEqual(linesOf(text.steps).map(line => line.line), [0, 2]);
  const { reading } = await readRecipe(text, answering({
    ingredients: [{ id: 'a', line: 1, quantity: 1, unit: null, name: 'egg', notes: null }],
    steps: [{ line: 0, uses: [] }, { line: 2, uses: [{ ingredientId: 'a', share: 1 }] }],
  }));
  const rows = readingAmounts(reading).steps;
  assert.deepEqual(rows.get('written-2'), [{ ingredientId: 'a', name: 'egg', notes: null, amount: '1' }]);
});

test('a reading that does not fit the words is refused at the save and left out when read back', async () => {
  const { reading } = await readRecipe(SAMPLE_RECIPE, standInModel);
  const edited = { ...SAMPLE_RECIPE, steps: `${SAMPLE_RECIPE.steps}\nCool.` };
  assert.throws(() => recipeRecord('r1', { ...edited, reading }, at), /must fit the recipe's own words/);
  assert.throws(() => recipeRecord('r1', { ...SAMPLE_RECIPE, reading: null }, at), /must fit/);
  assert.ok(!('reading' in fromStoredRecipe({ ...edited, id: 'r1', reading }).content));
});

// "For 2 loaves:" has a number in it, and is still only a heading.
const HEADED = { ingredients: 'For 2 loaves:\nSalt to taste', steps: 'Season.' };
const headed = (heading, uses = [{ ingredientId: 'b', share: null }]) => answering({
  ingredients: [
    { id: 'a', line: 0, quantity: null, unit: null, name: 'For 2 loaves', notes: 'heading', ...heading },
    { id: 'b', line: 1, quantity: null, unit: null, name: 'salt', notes: 'to taste' },
  ],
  steps: [{ line: 0, uses }],
});

test('a heading is listed as a heading in its own words, with no amount and no name to complain of', async () => {
  const { reading, flags } = await readRecipe(HEADED, headed());
  assert.deepEqual(flags.map(flag => flag.text), ['This line has a number, but no amount was read.']);
  assert.deepEqual(readingAmounts(reading).ingredients, [
    { ingredientId: 'a', heading: true, name: 'For 2 loaves' },
    { ingredientId: 'b', name: 'salt', notes: 'to taste', amount: '' },
  ]);
});

test('a heading whose words are not the line\'s is flagged', async () => {
  for (const name of ['for the loaves', '']) {
    const { flags } = await readRecipe(HEADED, headed({ name }));
    assert.ok(flags.some(flag => flag.text === 'The heading read is not the one written in this line.'), name);
  }
});

test('a step cannot use a heading, and a heading cannot carry an amount', async () => {
  for (const model of [headed({}, [{ ingredientId: 'a', share: null }]), headed({ quantity: 2 }), headed({ unit: 'loaf' })]) {
    await assert.rejects(readRecipe(HEADED, model), { message: 'The AI answer did not match the recipe' });
  }
});

test('every way a line writes a number is found', () => {
  for (const [line, numbers] of [
    ['2 eggs', [2]], ['1.5 kg', [1.5]], ['1/2 cup', [0.5]], ['1 1/2 cups', [1.5]], ['1½ cups', [1.5]], ['⅓ cup', [1 / 3]],
    ['2-3 cloves', [2, 3]], ['2 to 3', [2, 3]], ['1,000 g', [1000]], ['twelve figs', [12]], ['a dozen eggs', [12]], ['salt', []],
  ]) assert.deepEqual(numbersIn(line), numbers, line);
});

test('a third the AI rounded is the line\'s third, and a near miss is not', () => {
  const text = { ingredients: '1/3 cup oil\n0.3 cup water', steps: '' };
  const reading = quantities => ({ version: 1, steps: [], ingredients: quantities.map((quantity, line) => ({ id: `i${line}`, line, quantity, unit: 'cup', name: 'x', notes: null })) });
  assert.deepEqual(flagsFor(reading([0.333, 0.3]), text), []);
  assert.equal(flagsFor(reading([0.34, 0.33]), text).length, 2);
});
