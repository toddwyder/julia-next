import test from 'node:test';
import assert from 'node:assert/strict';

import { amountsIn, countLines, readRecipe } from './read-recipe.js';
import { runBatch } from './run-batch.js';

const item = (index, quantity, name, unit = null, notes = null) => ({ index, quantity, unit, name, notes });
// The model is a plain function, so these tests hand the reader the answers it must judge.
const answering = ingredients => async () => ({ ingredients });
const recipe = { title: 'Mash', lines: ['2 large (1-pound) russet potatoes, peeled', 'Salt', '1 1/2 cups milk'] };
const good = [item(1, 2, 'russet potato', null, 'large (1-pound), peeled'), item(2, null, 'salt'), item(3, 1.5, 'milk', 'cup')];

test('each source line comes back with quantity, unit, name, notes and flags, and a blank amount stays blank', async () => {
  const read = await readRecipe(recipe, answering(good));
  assert.deepEqual(read.lines[0], { line: recipe.lines[0], quantity: 2, unit: null, name: 'russet potato', notes: 'large (1-pound), peeled', quantityFlagged: false, flags: [] });
  assert.deepEqual(read.lines[1], { line: 'Salt', quantity: null, unit: null, name: 'salt', notes: null, quantityFlagged: false, flags: [] });
  assert.deepEqual(read.lines[2].flags, []);
  assert.deepEqual(read.flags, []);
});

test('an amount that is not in its line is flagged and left as the model gave it', async () => {
  const read = await readRecipe(recipe, answering([good[0], item(2, 1, 'salt', 'teaspoon'), item(3, 0.5, 'milk', 'cup')]));
  assert.equal(read.lines[1].quantity, 1);
  assert.deepEqual(read.lines[1].flags, ['Amount 1 is not written in the line']);
  // Half of "1 1/2" is not an amount the line states.
  assert.deepEqual(read.lines[2].flags, ['Amount 0.5 is not written in the line']);
});

test('a missing line, an extra entry and an empty name are flagged', async () => {
  const read = await readRecipe(recipe, answering([good[0], item(3, 1.5, ' '), item(4, null, 'butter')]));
  assert.deepEqual(read.lines.map(line => line.line), recipe.lines);
  assert.deepEqual(read.lines[1].flags, ['The AI returned nothing for this line']);
  assert.deepEqual(read.lines[2].flags, ['No ingredient name']);
  assert.deepEqual(read.flags, ['Extra entries from the AI that match no line: 1']);
});

test('fractions, mixed numbers, ranges and written numbers count as written in the line', () => {
  assert.deepEqual(amountsIn('1½ tsp salt'), [1.5]);
  assert.deepEqual(amountsIn('1-1/2 to 2 1/4 cups'), [1.5, 2.25]);
  assert.deepEqual(amountsIn('2-3 onions'), [2, 3]);
  assert.deepEqual(amountsIn('1,000 g, about 2.5 lb'), [1000, 2.5]);
  assert.deepEqual(amountsIn('One 7-ounce head'), [7, 1]);
});

const readOne = async (line, quantity) => (await readRecipe({ title: 'One', lines: [line] }, answering([item(1, quantity, 'thing')]))).lines[0];
const softly = quantity => `Check the amount: ${quantity} is in the line, but it may not be the amount of this ingredient`;
const unwritten = quantity => `Amount ${quantity} is not written in the line`;

for (const [name, line, quantity, flag] of [
  ['a number that is part of a name is not the amount', '5-spice powder', 5, softly(5)],
  ['a size is not the amount of a line that leads with another', '2 large russet potatoes (1-pound each)', 1, softly(1)],
  ['a near match is not a match', '1 cup milk', 1.005, unwritten(1.005)],
  ['the upper number of a range is softly flagged', '2-3 onions', 3, softly(3)],
  ['the lower number of a range is expected', '2-3 onions', 2, null],
  ['a blank amount stays blank', 'salt to taste', null, null],
  ['an invented amount is flagged', 'salt to taste', 1, unwritten(1)],
  ['a fraction', '1/2 cup sugar', 0.5, null],
  ['a garbled mixed number', '11/2 cups flour', 1.5, null],
  ['a unicode mixed number', '1½ tsp salt', 1.5, null],
  ['an amount after a tick box and "juice of"', '☐ Juice of 1 lemon', 1, null],
  ['the amount beside a name with a number in it', '5-spice powder, 1 tsp', 1, null],
  ['the number in the name, not the amount beside it', '5-spice powder, 1 tsp', 5, softly(5)],
  ['an amount written after the name', 'Oil, 2 tbsp', 2, null],
  ['the amount a line leads with, beside a size', '2 large potatoes (1-pound each)', 2, null],
  ['the size instead of the amount', '2 large potatoes (1-pound each)', 1, softly(1)],
  ['the only amount of a line that starts with words', 'Neutral oil, about 2 tbsp', 2, null],
  ['a number found nowhere in the line', 'Oil, 2 tbsp', 3, unwritten(3)],
]) {
  test(`${name}: "${line}" answered ${quantity}`, async () => {
    const read = await readOne(line, quantity);
    assert.equal(read.quantity, quantity);
    assert.deepEqual(read.flags, flag ? [flag] : []);
    assert.equal(read.quantityFlagged, flag !== null);
  });
}

for (const [line, quantity, flag] of [
  ['3 cloves garlic, minced', null, 'Amount missing'],
  ['½ tsp. salt', null, 'Amount missing'],
  ['11/2 cups flour', null, 'Amount missing'],
  ['two eggs', null, 'Amount missing'],
  ['2-3 onions', null, 'Amount missing'],
  ['3 cloves garlic, minced', 3, null],
  ['salt to taste', null, null],
  ['a splash of oil', null, null],
  ['Oil, 2 tbsp', null, 'Amount missing'],
  ['Neutral oil, about ½ cup', null, 'Amount missing'],
  ['Eggs, two', null, 'Amount missing'],
  ['Stock (1-pound carton), 2 cups', null, 'Amount missing'],
  ['1-to-2 onions', null, 'Amount missing'],
  ['⅒ tsp salt', null, 'Amount missing'],
  ['5-spice powder', null, null],
  ['Juice of 1 lemon', 1, null],
  ['1/3 cup oil', 0.333, null],
  ['1/3 cup oil', 0.3333333333, null],
  ['1/3 cup oil', 0.33, null],
  ['1/3 cup oil', 0.4, unwritten(0.4)],
  ['2/3 cup oil', 0.67, null],
  ['2/3 cup oil', 0.6667, null],
  ['1 cup oil', 1.005, unwritten(1.005)],
  ['1/8 tsp salt', 0.13, unwritten(0.13)],
]) {
  test(`amount check: "${line}" answered ${quantity} is ${flag ?? 'clean'}`, async () => {
    const read = await readOne(line, quantity);
    assert.equal(read.quantity, quantity);
    assert.deepEqual(read.flags, flag ? [flag] : []);
    assert.equal(read.quantityFlagged, flag !== null);
  });
}

test('"Juice of 1 lemon" left blank is flagged, a false alarm we accept', async () => {
  assert.deepEqual((await readOne('Juice of 1 lemon', null)).flags, ['Amount missing']);
});

test('a line that got no answer is counted once, as unanswered, and not as flagged', async () => {
  const read = await readRecipe(recipe, answering([good[0], good[2]]));
  assert.deepEqual(countLines([read]), { answered: 2, unanswered: 1, flagged: 0 });
});

test('there are never more flagged lines than lines read, even when no line was answered', async () => {
  const none = countLines([await readRecipe(recipe, answering([]))]);
  assert.deepEqual(none, { answered: 0, unanswered: 3, flagged: 0 });
  const some = countLines([await readRecipe(recipe, answering([item(2, 9, 'salt')]))]);
  assert.deepEqual(some, { answered: 1, unanswered: 2, flagged: 1 });
  for (const counts of [none, some]) assert.ok(counts.flagged <= counts.answered);
});

const busy = status => Object.assign(new Error('Try later'), { status });
const quietly = () => { const waits = []; return { waits, sleep: async ms => { waits.push(ms); }, spacingMs: 0, budgetMs: 600000 }; };

test('a 429 is retried three times with growing waits, then the recipe is not run and the rest still are', async () => {
  const run = quietly();
  let tries = 0;
  const results = await runBatch([{ title: 'Busy', lines: ['Salt'] }, { title: 'Fine', lines: ['Salt'] }], async prompt => {
    if (!prompt.includes('"Busy"')) return { ingredients: [item(1, null, 'salt')] };
    tries += 1;
    throw busy(429);
  }, run);
  assert.equal(tries, 4);
  assert.deepEqual(run.waits, [3000, 8000, 16000]);
  assert.equal(results[0].notRun, 'Google said it is busy');
  assert.equal(results[0].detail, '429');
  assert.equal(results[1].lines[0].name, 'salt');
});

test('a refused request is not retried and stops the recipes after it', async () => {
  const run = { ...quietly(), concurrency: 1 };
  let tries = 0;
  const results = await runBatch([recipe, recipe, recipe], async () => { tries += 1; throw busy(400); }, run);
  assert.equal(tries, 1);
  assert.deepEqual(run.waits, []);
  assert.ok(results.every(result => result.notRun === 'Google refused the request' && result.detail === '400'));
});

test('no more than two recipes are in flight', async () => {
  let inFlight = 0;
  let most = 0;
  await runBatch(Array.from({ length: 6 }, () => recipe), async () => {
    most = Math.max(most, inFlight += 1);
    await new Promise(resolve => setImmediate(resolve));
    inFlight -= 1;
    return { ingredients: good };
  }, quietly());
  assert.equal(most, 2);
});
