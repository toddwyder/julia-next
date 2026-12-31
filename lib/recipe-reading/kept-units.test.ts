import test from 'node:test';
import assert from 'node:assert/strict';

import { scaledCookStep, scaledReading } from '../scaled-recipe.ts';
import { itemsFromRecipe } from '../shopping/from-recipe.ts';
import { shownReading } from '../shown-reading.ts';
import { keptUnits } from './kept-units.ts';

const row = (quantity: number | null, unit: string | null, name: string, notes: string | null = null, line = 0) =>
  ({ id: `${line}-${name}`, line, quantity, unit, name, notes, icon: null });
const read = (...ingredients: ReturnType<typeof row>[]) => ({ version: 1 as const, ingredients, steps: [] });

test('a unit the line opens with goes back beside the number it was read with', () => {
  for (const [line, quantity, unit] of [
    ['1.2 litres/2 pints hot vegetable stock', 1.2, 'l'],
    ['250ml whole milk', 250, 'ml'],
    ['2 tbsp. olive oil', 2, 'tablespoon'],
    ['about 1½ cups rice', 1.5, 'cup'],
    ['- 500 g plain flour', 500, 'g'],
    ['1 and 1/2 teaspoons salt', 1.5, 'teaspoon'],
    ['1 cup 2% milk', 1, 'cup'],
    ['1 pound (450g) mince', 1, 'pound'],
  ] as const) {
    const kept = keptUnits(read(row(quantity, null, 'food')), line);
    assert.equal(kept.reading.ingredients[0].unit, unit, line);
    assert.equal(kept.unitsPutBack, 1, line);
  }
});

test('a line that lost no unit is left exactly as it was read', () => {
  for (const [line, ...rows] of [
    ['1.2 litres stock', row(1.2, 'l', 'stock')],
    ['1.2 litres vegetable stock', row(1.2, null, 'litres vegetable stock')],
    ['2 large eggs', row(2, null, 'large eggs')],
    ['3 cloves garlic', row(3, null, 'garlic', 'cloves')],
    ['400g can chopped tomatoes', row(400, null, 'chopped tomatoes')],
    ['2 litre bottles of cola', row(2, null, 'cola')],
    ['1 400g tin beans', row(1, null, 'beans', '400g tin')],
    ['stock made with 2 litres water', row(2, null, 'stock')],
    ['1-2 litres water', row(1, null, 'water')],
    ['1-1.2 litres water', row(1, null, 'water')],
    ['1 cup plus 2 tbsp flour', row(1, null, 'flour')],
    ['1 cup + 2 tablespoons flour', row(1, null, 'flour')],
    ['2 lb 2 oz potatoes', row(2, null, 'potatoes')],
    ['1 cup to 2 cups stock', row(1, null, 'stock')],
    ['1 litre-sized jar of pickles', row(1, null, 'pickles')],
    ['2 cups flour and 2 eggs', row(2, null, 'flour'), row(2, null, 'eggs')],
  ] as const) {
    const reading = read(...rows);
    assert.deepEqual(keptUnits(reading, line), { reading, unitsPutBack: 0 }, line);
  }
});

test('a saved recipe shows its lost unit where the note says the same amount', () => {
  const line = '1.2 litres/2 pints hot vegetable stock';
  const saved = read(row(1.2, null, 'vegetable stock', 'hot, 1.2 litres/2 pints'));
  assert.equal(shownReading(saved, line).ingredients[0].unit, 'l');
  assert.equal(shownReading(saved, line).ingredients[0].notes, 'hot, 1.2 litres/2 pints');
  assert.equal(saved.ingredients[0].unit, null);
  // With no such amount in the note, or no lines at hand, it shows as saved.
  const bare = read(row(1.2, null, 'vegetable stock', 'hot'));
  assert.deepEqual(shownReading(bare, line), bare);
  assert.deepEqual(shownReading(saved), saved);
});

test('the recipe page, cook mode and the shopping checklist all say the unit', () => {
  const content = { ingredients: '1.2 litres/2 pints hot vegetable stock', steps: 'Add the stock.', reading: { ...read(row(1.2, null, 'vegetable stock', 'hot, 1.2 litres/2 pints')), steps: [{ line: 0, uses: [{ ingredientId: '0-vegetable stock', share: 1 }] }] } };
  const shown = scaledReading(content.reading, 2, 'written', content.ingredients);
  assert.equal(shown.ingredients[0].amount, '2.4 l');
  assert.equal(shown.steps.get('written-0')![0].amount, '2.4 l');
  const [item] = itemsFromRecipe({ id: 'r', title: 'Soup', content: { kind: 'written', ...content } }, 2);
  assert.match(JSON.stringify(item), /2\.4 l/);
});

test('a unit put back when shown says exactly what the stored unit says, on every screen', () => {
  for (const [quantity, written, unit] of [
    [1.2, 'litres', 'l'], [1.25, 'kg', 'kg'], [0.75, 'kg', 'kg'], [1.063, 'kg', 'kg'],
    [250, 'g', 'g'], [250, 'ml', 'ml'], [1.5, 'cups', 'cup'], [0.66, 'cup', 'cup'], [3, 'tablespoons', 'tablespoon'],
  ] as const) {
    const line = `${quantity} ${written} vegetable stock`;
    const content = (stored: string | null) => ({
      ingredients: line,
      steps: `Add the vegetable stock.\nPour in ${quantity} ${written} vegetable stock.`,
      reading: {
        ...read(row(quantity, stored, 'vegetable stock', `hot, ${quantity} ${written}`)),
        steps: [{ line: 0, uses: [{ ingredientId: '0-vegetable stock', share: 0.5 }] }, { line: 1, uses: [{ ingredientId: '0-vegetable stock', share: 1 }] }],
      },
    });
    for (const system of ['written', 'metric', 'imperial'] as const) {
      for (const factor of [0.5, 1, 2, 3]) {
        const shown = (stored: string | null) => {
          const recipe = content(stored);
          return {
            page: scaledReading(recipe.reading, factor, system, line),
            cook: recipe.steps.split('\n').map((instruction, at) => scaledCookStep(recipe, { id: `written-${at}`, instruction }, factor, system)),
            list: itemsFromRecipe({ id: 'r', title: 'Soup', content: { kind: 'written', ...recipe } }, factor, system),
          };
        };
        assert.deepEqual(shown(null), shown(unit), `${line} ${system} x${factor}`);
      }
    }
  }
});
