import test from 'node:test';
import assert from 'node:assert/strict';

import { amountsIn, readRecipe } from './read-recipe.js';
import { runBatch } from './run-batch.js';

const item = (index, quantity, name, unit = null, notes = null) => ({ index, quantity, unit, name, notes });
// The model is a plain function, so these tests hand the reader the answers it must judge.
const answering = ingredients => async () => ({ ingredients });
const recipe = { title: 'Mash', lines: ['2 large (1-pound) russet potatoes, peeled', 'Salt', '1 1/2 cups milk'] };
const good = [item(1, 2, 'russet potato', null, 'large (1-pound), peeled'), item(2, null, 'salt'), item(3, 1.5, 'milk', 'cup')];

test('each source line comes back with quantity, unit, name, notes and flags, and a blank amount stays blank', async () => {
  const read = await readRecipe(recipe, answering(good));
  assert.deepEqual(read.lines[0], { line: recipe.lines[0], quantity: 2, unit: null, name: 'russet potato', notes: 'large (1-pound), peeled', flags: [] });
  assert.deepEqual(read.lines[1], { line: 'Salt', quantity: null, unit: null, name: 'salt', notes: null, flags: [] });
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
  assert.equal(results[0].notRun, 'gate: not run (429: Try later)');
  assert.equal(results[1].lines[0].name, 'salt');
});

test('a refused request is not retried and stops the recipes after it', async () => {
  const run = { ...quietly(), concurrency: 1 };
  let tries = 0;
  const results = await runBatch([recipe, recipe, recipe], async () => { tries += 1; throw busy(400); }, run);
  assert.equal(tries, 1);
  assert.deepEqual(run.waits, []);
  assert.ok(results.every(result => result.notRun === 'gate: not run (400: Try later)'));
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
