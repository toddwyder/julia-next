// "2 cookies" halved is "1 cookie", not "1 cooky": a word ending "-ies" goes back to "-ie" or "-y".
import assert from 'node:assert/strict';
import test from 'node:test';

import { scaleLine } from './scale.ts';
import { scaledCookStep } from './scaled-recipe.ts';
import type { Reading } from './recipe-reading/shape.js';

// [one, many]
const FAMILY: [string, string][] = [
  ['cookie', 'cookies'], ['brownie', 'brownies'], ['pie', 'pies'], ['smoothie', 'smoothies'],
  ['berry', 'berries'], ['cherry', 'cherries'], ['anchovy', 'anchovies'], ['strawberry', 'strawberries'], ['chilli', 'chillies'],
];

test('a line says one with its single word and more with its plural', () => {
  for (const [one, many] of FAMILY) {
    assert.equal(scaleLine(`2 ${many}`, 0.5), `1 ${one}`, many);
    assert.equal(scaleLine(`4 ${many}`, 0.5), `2 ${many}`, many);
    assert.equal(scaleLine(`1 ${one}`, 2), `2 ${one === 'chilli' ? 'chillis' : many}`, one);
  }
  assert.equal(scaleLine('2 mince pies', 0.5), '1 mince pie');
});

test('cook mode says the same in a step', () => {
  // A step saying "chillies" is given no amount for a "chilli" row, so there is no number to agree with.
  for (const [one, many] of FAMILY.filter(([one]) => one !== 'chilli')) {
    const said = (quantity: number, word: string, factor: number) => {
      const reading: Reading = { version: 1, ingredients: [{ id: 'a', line: 0, quantity, unit: null, name: one, notes: null }], steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }] };
      const instruction = `Add the ${word} and stir.`;
      return scaledCookStep({ ingredients: `${quantity} ${word}`, steps: instruction, reading }, { id: 'written-0', instruction }, factor)
        .pieces.map(piece => piece.amount ? `${piece.amount} ` : piece.text).join('');
    };
    assert.equal(said(2, many, 0.5), `Add 1 ${one} and stir.`, many);
    assert.equal(said(4, many, 0.5), `Add 2 ${many} and stir.`, many);
  }
});
