import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from '../../../../../lib/scale.ts';
import { scaledCookStep, scaledReading } from '../../../../../lib/scaled-recipe.ts';
import { itemsFromRecipe } from '../../../../../lib/shopping/from-recipe.ts';
import { combine, sourcesOf } from '../../../../../lib/shopping/list.ts';

test('There is no ⅛ cup: an eighth of a cup reads as 2 tablespoons in every unit, on the recipe page, in cook mode, on the shopping checklist and on the shopping list.', () => {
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
    // The checklist and the list show the same rows: what Add to list offers, and what an earlier add left there.
    for (const system of ['written', 'imperial'] as const) {
      for (const content of [{ kind: 'written' as const, ingredients: line, reading }, { kind: 'written' as const, ingredients: line }]) {
        const [row] = combine(itemsFromRecipe({ id: 'r', title: 'Recipe', content }, 1, system).map(item => ({ ...item, id: 'a', done: false, createdAt: '' })));
        assert.equal(row.amount || row.name, 'reading' in content ? said : `${said} milk`);
      }
    }
    const kept = { id: 'a', name: 'milk', aisle: 'dairy' as const, done: false, createdAt: '', recipeId: 'r', recipe: 'Recipe', amount: `${Math.floor(quantity) || ''}${{ 1: '⅛', 3: '⅜' }[quantity * 8 % 8]} cups`, quantity, unit: 'cup' };
    assert.equal(combine([kept])[0].amount, said);
    assert.equal(sourcesOf([kept])[0].amount, said);
    // Metric says it in grams or millilitres, never in cups.
    assert.doesNotMatch(scaleLine(line, 1, 'metric', true), /cup/);
    assert.doesNotMatch(scaledReading(reading, 1, 'metric', line).ingredients[0].amount!, /cup/);
  }
  // ⅛ teaspoon is a measure, and stays.
  assert.equal(scaleLine('1/8 teaspoon salt', 1), '1/8 teaspoon salt');
  assert.equal(scaleLine('1/4 teaspoon salt', 0.5), '⅛ teaspoon salt');
});
