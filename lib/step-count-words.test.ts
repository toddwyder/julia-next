import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { scaledCookStep, scaledReading } from './scaled-recipe.ts';

// What cook mode prints for one step: the amounts in the words, as recipe-view.tsx draws them.
function said(quantity: number, name: string, instruction: string, factor = 1, unit: string | null = null): string {
  const ingredients = `${quantity} ${unit ?? ''} ${name}`;
  const reading: Reading = {
    version: 1,
    ingredients: [{ id: 'a', line: 0, quantity, unit, name, notes: null }],
    steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }] }],
  };
  return scaledCookStep({ ingredients, steps: instruction, reading }, { id: 'written-0', instruction }, factor).pieces
    .map(piece => !piece.amount ? piece.text : piece.after ? ` (${piece.amount})` : `${piece.amount} `).join('');
}

test('a counted ingredient agrees with its amount at half, original and double', () => {
  // [name as read, the step's word, one, many], each in a recipe for one, two and three.
  const counted: [string, string, string][] = [
    ['egg', 'egg', 'eggs'], ['garlic clove', 'garlic clove', 'garlic cloves'], ['onion', 'onion', 'onions'],
    ['red onion', 'red onion', 'red onions'], ['tomato', 'tomato', 'tomatoes'], ['tortilla', 'tortilla', 'tortillas'],
    ['lime', 'lime', 'limes'], ['bay leaf', 'bay leaf', 'bay leaves'], ['egg yolk', 'egg yolk', 'egg yolks'],
  ];
  const amounts: Record<number, string[]> = { 1: ['½', '1', '2'], 2: ['1', '2', '4'], 3: ['1½', '3', '6'] };
  // Scaled eggs and yolks are whole.
  const whole: Record<number, string[]> = { 1: ['1', '1', '2'], 2: ['1', '2', '4'], 3: ['2', '3', '6'] };
  for (const [name, one, many] of counted) for (const [quantity, shown] of Object.entries(name.startsWith('egg') ? whole : amounts)) {
    [0.5, 1, 2].forEach((factor, i) => {
      const word = ['½', '1'].includes(shown[i]) ? one : many;
      // A recipe for one may say it either way. For more than one, a step is only
      // given an amount where it says the plural.
      // ("bay leaves" does not match the name "bay leaf", so gets none either.)
      const words = Number(quantity) > 1 ? [many] : name === 'bay leaf' ? [one] : [one, many];
      for (const written of words) {
        assert.equal(said(Number(quantity), name, `Add the ${written} and stir.`, factor), `Add ${shown[i]} ${word} and stir.`, `${quantity} ${name} x ${factor}`);
      }
    });
  }
});

test('only the counted word changes', () => {
  assert.equal(said(1, 'egg', 'Whisk the beaten egg, then pour.', 2), 'Whisk 2 beaten eggs, then pour.');
  assert.equal(said(3, 'egg', 'Crack the eggs into a bowl.', 0.5), 'Crack 2 eggs into a bowl.');
  // An adverb after the word is not another name.
  assert.equal(said(1, 'egg', 'Beat the egg very well.', 2), 'Beat 2 eggs very well.');
  assert.equal(said(2, 'egg', 'Beat the eggs very well.', 0.5), 'Beat 1 egg very well.');
  assert.equal(said(1, 'egg', 'Whisk the egg just until combined.', 2), 'Whisk 2 eggs just until combined.');
  // The ingredient's word here belongs to another thing.
  assert.equal(said(1, 'egg', 'Brush with the egg wash.', 2), 'Brush with 2 egg wash.');
  assert.equal(said(1, 'onion', 'Fry the onion rings.', 2), 'Fry 2 onion rings.');
  // A part of the whole keeps its sentence.
  assert.equal(said(1, 'egg', 'Add half the egg.', 2), 'Add half the egg (2).');
  // A measured ingredient is not counted.
  assert.equal(said(2, 'egg white', 'Fold in the egg white.', 1, 'cup'), 'Fold in 2 cups egg white.');
  assert.equal(said(1, 'asparagus', 'Trim the asparagus.', 0.5), 'Trim ½ asparagus.');
});

test('words that only look like plurals or other names', () => {
  assert.equal(said(1, 'mushroom', 'Slice the mushroom.', 2), 'Slice 2 mushrooms.');
  assert.equal(said(1, 'biscuit', 'Crumble the biscuit.', 2), 'Crumble 2 biscuits.');
  assert.equal(said(2, 'brownie', 'Top the brownies.', 0.5), 'Top 1 brownie.');
  assert.equal(said(1, 'egg', 'Beat the Egg.', 2), 'Beat 2 Eggs.');
  assert.equal(said(1, 'egg', 'Brush with the egg-wash', 2), 'Brush with the egg-wash');
  assert.equal(said(1, 'egg', 'Brush with the egg-wash.', 2), 'Brush with the egg-wash.');
});

test('a read recipe at another size agrees its rows and keeps what has no number', () => {
  const reading: Reading = {
    version: 1,
    ingredients: [
      { id: 'a', line: 0, quantity: 1, unit: null, name: 'egg', notes: null },
      { id: 'b', line: 1, quantity: null, unit: null, name: 'salt', notes: 'to taste' },
      { id: 'c', line: 2, quantity: 1, unit: 'cup', name: 'flour', notes: 'plus ⅛ cup for dusting' },
      { id: 'd', line: 3, quantity: 1, unit: 'clove', name: 'garlic', notes: null },
      { id: 'h', line: 4, quantity: null, unit: null, name: 'For the glaze:', notes: 'heading' },
    ],
    steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }, { ingredientId: 'c', share: null }] }],
  };
  const text = '1 egg\nsalt to taste\n1 cup flour\n1 clove garlic (5 g)\nFor the glaze:';
  const { ingredients, steps } = scaledReading(reading, 2, 'metric', text);
  assert.deepEqual([ingredients[0].name, ingredients[1].notes, ingredients[3].amount], ['eggs', 'to taste', '2 cloves']);
  assert.equal(steps.get('written-0')![1].amount, '');
  assert.deepEqual([ingredients[4].name, ingredients[4].heading], ['For the glaze:', true]);
  const written = scaledReading(reading, 1);
  assert.equal(written.steps.get('written-0')![0].amount, '1');
  assert.equal(written.ingredients[2].notes, 'plus 2 tablespoons for dusting');
});

test('cook mode gives each ingredient its own amount, and keeps a written recipe\'s in imperial', () => {
  const reading: Reading = {
    version: 1,
    ingredients: [
      { id: 'a', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: '120 g' },
      { id: 'b', line: 1, quantity: 1, unit: 'cup', name: 'water', notes: null },
    ],
    steps: [{ line: 0, uses: [{ ingredientId: 'a', share: 1 }, { ingredientId: 'b', share: 1 }] }],
  };
  const instruction = 'Mix the water and flour.';
  const amounts = (content: { ingredients: string; steps: string; reading?: Reading }, system: 'metric' | 'imperial') =>
    scaledCookStep(content, { id: 'written-0', instruction }, 1, system).pieces.flatMap(piece => piece.amount ?? []);
  assert.deepEqual(amounts({ ingredients: '1 cup flour\n1 cup water', steps: instruction, reading }, 'metric'), ['about 235 g', '120 g']);
  assert.deepEqual(amounts({ ingredients: '1 cup flour\n1 cup water', steps: instruction }, 'imperial'), ['1 cup', '1 cup']);
});
