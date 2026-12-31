import assert from 'node:assert/strict';
import test from 'node:test';

import { mixedOpening } from '../scale.ts';
import { scaledCookStep, scaledReading } from '../scaled-recipe.ts';
import { itemsFromRecipe } from '../shopping/from-recipe.ts';
import { handleRecipeReading } from './handle-request.ts';
import type { Reading } from './shape.js';

const LINE = '2 cups + 2 Tablespoons (266g) all-purpose flour (spooned & leveled)';
const STEP = 'Whisk the flour in.';

async function read(line: string, amount: { quantity: number | null; unit: string | null; notes: string | null; name?: string }) {
  const answer = {
    ingredients: [{ id: 'flour', line: 0, name: 'all-purpose flour', icon: null, ...amount }],
    steps: [{ line: 0, uses: [{ ingredientId: 'flour', share: 1 }] }],
  };
  // A preview's own server, where the answer given here stands in for the AI's.
  const sent = new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify({ ingredients: line, steps: STEP }) });
  const { response } = await handleRecipeReading(sent, { env: { JULIA_PREVIEW_DEMO: '1', JULIA_AI_READ_FAKE: '1' }, standIn: async () => structuredClone(answer) });
  return await response.json() as { reading: Reading; flags: unknown[] };
}

const SPLITS = {
  // What the live run of 30 December showed, rebuilt from its screens.
  'the first part, the rest in the note': { quantity: 2, unit: 'cup', notes: '+ 2 Tablespoons (spooned & leveled)' },
  'the whole as a fraction': { quantity: 2.125, unit: 'cup', notes: 'spooned & leveled' },
  'the whole, rounded': { quantity: 2.13, unit: 'cup', notes: 'spooned & leveled' },
  'the rest left out': { quantity: 2, unit: 'cup', notes: 'spooned & leveled' },
  'the last part, the first in the note': { quantity: 2, unit: 'tablespoon', notes: '2 cups +, spooned & leveled' },
  'all of it in the smaller measure': { quantity: 34, unit: 'tablespoon', notes: 'spooned & leveled' },
  'the whole said again in the note': { quantity: 2.125, unit: 'cup', notes: '2 cups plus 2 tbsp, spooned & leveled' },
  'the rest after the other notes': { quantity: 2, unit: 'cup', notes: 'spooned & leveled, plus 2 tablespoons' },
  'no amount read': { quantity: null, unit: null, notes: '2 cups + 2 Tablespoons, spooned & leveled' },
  'the rest in the name': { quantity: 2, unit: 'cup', notes: 'spooned & leveled', name: '+ 2 tablespoons all-purpose flour' },
};

for (const [how, amount] of Object.entries(SPLITS)) {
  test(`${how}: every screen says the recipe's own amount`, async () => {
    const { reading, flags } = await read(LINE, amount);
    assert.deepEqual(flags, []);
    const [flour] = reading.ingredients;
    assert.equal(flour.quantity, 2.125);
    assert.equal(flour.unit, 'cup');
    assert.equal(flour.name, 'all-purpose flour');
    assert.doesNotMatch(flour.notes ?? '', /\d(?!\d*g)|^\+/);
    const content = { kind: 'written' as const, ingredients: LINE, steps: STEP, reading };
    for (const [system, factor, said, listed] of [
      ['written', 1, '2 cups + 2 tablespoons', '2 cups + 2 tablespoons'],
      ['imperial', 1, '2 cups + 2 tablespoons', '2 cups + 2 tablespoons'],
      ['imperial', 0.5, '1 cup + 1 tablespoon', '1 cup + 1 tablespoon'],
      // The line's 266g, which no split above read, is put back (JUL-525), so the list says it too.
      ['metric', 1, '266 g', '266 g'],
      ['metric', 0.5, '133 g', '133 g'],
      ['metric', 2, '532 g', '532 g'],
    ] as const) {
      assert.equal(scaledReading(reading, factor, system, LINE).ingredients[0].amount, said);
      const cook = scaledCookStep(content, { id: 'written-0', instruction: STEP }, factor, system);
      assert.equal(cook.rows![0].amount, said);
      // The checklist and the shopping list take their amounts from here.
      assert.equal(itemsFromRecipe({ id: 'r', title: 'R', content }, factor, system)[0].amount, listed);
    }
  });
}

test('only an amount that is one amount is made whole', () => {
  for (const line of ['1 cup (125g) plus 2 tablespoons (16g) flour', '1 cup sugar, plus 2 tablespoons for topping', '1 cup plus 2 sticks butter',
    '1 lb plus 2 cups stock', '1 cup + 1 cup flour', '1-2 cups + 1 tablespoon flour', '1 cup + 1 tablespoon to 3 tablespoons milk', '3/4 cup water, plus more as needed', '2 cups flour']) {
    assert.equal(mixedOpening(line), null, line);
  }
  for (const [line, quantity, unit] of [['1 lb 4 oz beef', 1.25, 'pound'], ['1 tbsp & 1 tsp salt', 4 / 3, 'tablespoon'], ['1 cup and 2 tablespoons milk', 1.125, 'cup']] as const) {
    const mixed = mixedOpening(line)!;
    assert.ok(Math.abs(mixed.quantity - quantity) < 1e-9, line);
    assert.equal(mixed.unit, unit, line);
  }
});

test('a note about a use of its own, or about something else, is kept', async () => {
  for (const notes of ['2 tablespoons for dusting', 'plus more for shaping', '+ coarse sugar', 'about 8 oz']) {
    const { reading } = await read(LINE, { quantity: 2, unit: 'cup', notes });
    // Beside the note, the weight the reading left out (JUL-525).
    assert.equal(reading.ingredients[0].notes, `266g, ${notes}`);
  }
});
