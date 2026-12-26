import assert from 'node:assert/strict';
import test from 'node:test';

import { INGREDIENT_ICONS, iconSrc } from '../../../../../lib/ingredient-icons.js';
import { buildPrompt } from '../../../../../lib/recipe-reading/read-recipe.js';
import { parseReading } from '../../../../../lib/recipe-reading/shape.js';

// The real AI is not asked here: what Julia tells it, and what Julia keeps of its answer.
test('Red, white and yellow onions all show the onion icon.', () => {
  const lines = ['1 red onion', '1 white onion', '1 yellow onion'];
  const prompt = buildPrompt({ ingredients: lines.join('\n'), steps: 'Chop.' });
  assert.ok(prompt.includes('Colour, variety, cut, size, preparation, brand and plural do not matter: one icon serves every kind of that ingredient.'));
  assert.ok(prompt.includes('- "1 red onion, sliced" is "yellow-onion".'));
  // There is no other onion bulb icon for a colour to go to.
  assert.deepEqual(Object.keys(INGREDIENT_ICONS).filter(id => id.includes('onion')), ['yellow-onion']);

  const reading = parseReading({
    version: 1,
    ingredients: lines.map((_, line) => ({ id: `i${line}`, line, quantity: 1, unit: null, name: 'onion', notes: null, icon: 'yellow-onion' })),
    steps: [{ line: 0, uses: [] }],
  }, lines.join('\n'), 'Chop.');
  assert.deepEqual(reading?.ingredients.map(({ icon }) => iconSrc(icon)), Array(3).fill('/icons/yellow-onion.webp'));
});
