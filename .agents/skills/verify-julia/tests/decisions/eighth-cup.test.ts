import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from '../../../../../lib/scale.ts';
import { scaledCookStep, scaledReading } from '../../../../../lib/scaled-recipe.ts';

test('There is no ⅛ cup: an eighth of a cup reads as 2 tablespoons in every unit, on the recipe page and in cook mode.', () => {
  const instruction = 'Add the milk.';
  for (const [quantity, said] of [[0.125, '2 tablespoons'], [0.375, '¼ cup + 2 tablespoons'], [2.125, '2 cups + 2 tablespoons']] as const) {
    const line = `${Math.floor(quantity) || ''} ${quantity * 8 % 8}/8 cup milk`.trim();
    const reading = { version: 1 as const, ingredients: [{ id: 'i', line: 0, quantity, unit: 'cup', name: 'milk', notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] };
    for (const system of ['written', 'imperial'] as const) {
      // A recipe Julia has read, and one that is only its words.
      assert.equal(scaleLine(line, 1, system), `${said} milk`);
      assert.equal(scaledReading(reading, 1, system, line).ingredients[0].amount, said);
      for (const content of [{ ingredients: line, steps: instruction, reading }, { ingredients: line, steps: instruction }]) {
        const { pieces } = scaledCookStep(content, { id: 'written-0', instruction }, 1, system);
        assert.deepEqual(pieces.flatMap(piece => piece.amount ?? []), [said]);
      }
    }
    // Metric says it in grams or millilitres, never in cups.
    assert.doesNotMatch(scaleLine(line, 1, 'metric', true), /cup/);
    assert.doesNotMatch(scaledReading(reading, 1, 'metric', line).ingredients[0].amount!, /cup/);
  }
  // ⅛ teaspoon is a measure, and stays.
  assert.equal(scaleLine('1/8 teaspoon salt', 1), '1/8 teaspoon salt');
  assert.equal(scaleLine('1/4 teaspoon salt', 0.5), '⅛ teaspoon salt');
});
