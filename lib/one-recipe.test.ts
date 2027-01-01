// One made-up recipe from the web page to the shopping checklist: the import reads the page, a saved
// AI reading of its lines goes through the server's own checks (no AI is asked), and what the recipe
// page, cook mode and the checklist then say is read at its own size, half and double.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readRecipePage } from './lost-space.ts';
import { handleRecipeReading } from './recipe-reading/handle-request.ts';
import { scaledCookStep, scaledLines, scaledReading } from './scaled-recipe.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';

const LINE = '1 1/2 cups (190 g) plain flour';
const STEP = 'Tip the flour into a bowl.';
const data = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Flatbread', recipeIngredient: [LINE], recipeInstructions: [{ '@type': 'HowToStep', text: STEP }] });
const PAGE = `<html><head><script type="application/ld+json">${data}</script></head><body></body></html>`;

// As an AI may answer: the unit and the weight left out, for the server to put back.
const ANSWER = {
  ingredients: [{ id: 'i1', line: 0, quantity: 1.5, unit: null, name: 'plain flour', notes: null, icon: null }],
  steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 1 }] }],
};

test('a mixed fraction, a weight and a unit are right from import to shopping checklist at every size', async () => {
  const read = readRecipePage(PAGE, 'https://example.com/flatbread');
  assert.equal(read.kind, 'recipe');
  if (read.kind !== 'recipe') return;
  const { ingredients, steps } = read.draft;
  assert.deepEqual([ingredients, steps], [LINE, STEP]);

  const { response } = await handleRecipeReading(
    new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify({ ingredients, steps }) }),
    { env: { JULIA_PREVIEW_DEMO: '1', JULIA_AI_READ_FAKE: '1' }, standIn: async () => structuredClone(ANSWER) },
  );
  assert.equal(response.status, 200);
  const content = { ingredients, steps, reading: (await response.json()).reading };

  const said = (factor: number) => {
    const [row] = scaledReading(content.reading, factor, 'written', ingredients).ingredients;
    const cooked = scaledCookStep(content, { id: 'written-0', instruction: STEP }, factor, 'written');
    // On the checklist the recipe's own units say cups, and Metric says the recipe's own weight.
    const checklist = (system: 'written' | 'metric') => {
      const [item] = itemsFromRecipe({ id: 'r', title: 'Flatbread', content: { kind: 'written', ...content } }, factor, system);
      return `${item.name}: ${item.amount}`;
    };
    return {
      lines: scaledLines(ingredients, factor, 'written', true),
      page: `${row.amount} ${row.name} (${row.notes})`,
      // As cook mode draws its pieces (app/recipes/recipe-view.tsx).
      cook: cooked.pieces.map(piece => (piece.amount ? `${piece.amount} ` : piece.text)).join(''),
      list: checklist('written'),
      metric: checklist('metric'),
    };
  };
  assert.deepEqual([1, 0.5, 2].map(said), [
    { lines: '1 1/2 cups (190 g) plain flour', page: '1½ cups plain flour (190 g)', cook: 'Tip 1½ cups flour into a bowl.', list: 'plain flour: 1½ cups', metric: 'plain flour: 190 g' },
    { lines: '¾ cup (95 g) plain flour', page: '¾ cup plain flour (95 g)', cook: 'Tip ¾ cup flour into a bowl.', list: 'plain flour: ¾ cup', metric: 'plain flour: 95 g' },
    { lines: '3 cups (380 g) plain flour', page: '3 cups plain flour (380 g)', cook: 'Tip 3 cups flour into a bowl.', list: 'plain flour: 3 cups', metric: 'plain flour: 380 g' },
  ]);
});
