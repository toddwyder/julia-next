// What cook mode shows after a step or an ingredient is edited. A wording that does not
// say the amount for certain shows none.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cookStep } from './cook-step.ts';
import { cookableSteps } from './recipe-display.js';
import { addedIngredient, draftOf, fieldsToSave, type Draft, type Fields } from './recipe-edit.ts';

type Line = [quantity: number | null, unit: string | null, name: string];
type Step = [words: string, uses?: [line: number, share: number | null][]];

function recipe(ingredients: Line[], steps: Step[]) {
  return draftOf('Test', {
    ingredients: ingredients.map(line => line.filter(part => part !== null).join(' ')).join('\n'),
    steps: steps.map(([words]) => words).join('\n'),
    reading: {
      version: 1,
      ingredients: ingredients.map(([quantity, unit, name], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null, icon: null })),
      steps: steps.map(([, uses = []], line) => ({ line, uses: uses.map(([at, share]) => ({ ingredientId: `i${at}`, share })) })),
    },
  });
}

function saved(draft: Draft): Fields {
  const checked = fieldsToSave(draft);
  assert.ok('fields' in checked, JSON.stringify(checked));
  return checked.fields;
}

/** Each step as the cook sees it: the sentence with its amounts, and what is listed under it. */
function cooked(draft: Draft) {
  const content = { kind: 'written' as const, ...saved(draft) };
  return cookableSteps(content).map((step: { id: string; instruction: string }) => {
    const { pieces, rows } = cookStep(content, step);
    return {
      says: pieces.map(piece => (piece.amount ? `[${piece.amount}] ` : piece.text)).join(''),
      uses: (rows ?? []).map((row: { amount?: string; name: string }) => `${row.amount} ${row.name}`.trim()),
    };
  });
}
const listed = (draft: Draft) => cooked(draft).map((step: { uses: string[] }) => step.uses);

const flour: Line = [2, 'cup', 'flour'];

test('a step that states its own quantity shows that quantity', () => {
  for (const [words, shown] of [['Add 0.25 cups flour.', '¼ cup flour'], ['Add half a cup of flour.', '½ cup flour'], ['Add 1 1/2 cups flour.', '1½ cups flour']]) {
    const draft = recipe([flour], [['Stir in the flour.', [[0, 1]]]]);
    draft.steps[0].words = words;
    assert.deepEqual(listed(draft), [[shown]], words);
  }
});

test('a quantity that cannot be read for certain shows none', () => {
  for (const words of ['Add 1-2 cups flour.', 'Add a few spoons of flour.', 'Add 100 g flour.', 'Add 3 cups flour.', 'Add some of the flour.', 'Add the flour (2 tbsp).', 'Add half the remaining flour.', 'Add twice the flour.',
    'Add the flour, reserving 2 tablespoons.', 'Add all but 2 tablespoons of the flour.', 'Toss the chicken in flour.', 'Add the other half of the flour.', 'Set aside the flour.',
    'Add the flour, about half of it.', 'Add the flour, but only half.', 'Add flour, a little at first.', 'Add the flour but leave a third of it.']) {
    const draft = recipe([flour], [['Stir in the flour.', [[0, 1]]]]);
    draft.steps[0].words = words;
    assert.deepEqual(listed(draft), [['flour']], words);
  }
});

test('the rest is worked out again when another step takes a different part', () => {
  const draft = recipe([flour], [['Add half the flour.', [[0, 0.5]]], ['Add the rest of the flour.', [[0, 0.5]]]]);
  draft.steps[0].words = 'Add a quarter of the flour.';
  assert.deepEqual(listed(draft), [['½ cup flour'], ['1½ cups flour']]);
});

test('the rest shows none when it cannot be sure what the other steps left', () => {
  const draft = recipe([flour], [['Add half the flour.', [[0, 0.5]]], ['Add the rest of the flour.', [[0, 0.5]]]]);
  draft.steps[0].words = 'Add some of the flour.';
  assert.deepEqual(listed(draft), [['flour'], ['flour']]);
  const removed = recipe([flour], [['Add half the flour.', [[0, 0.5]]], ['Add the rest of the flour.', [[0, 0.5]]]]);
  removed.steps.shift();
  assert.deepEqual(listed(removed), [['flour']]);
});

test('a step that now says to add an unlinked ingredient is linked to it', () => {
  const draft = recipe([flour], [['Do not add the flour yet.']]);
  draft.steps[0].words = 'Add the flour.';
  assert.deepEqual(listed(draft), [['2 cups flour']]);
});

test('a link stays while the step still names the ingredient, one or many', () => {
  const draft = recipe([[10, null, 'berries']], [['Chop the berries.', [[0, 1]]]]);
  draft.steps[0].words = 'Put 1 berry aside.';
  assert.deepEqual(listed(draft), [['1 berries']]);
});

test('serving with a new ingredient takes none of it from the step that mixes it in', () => {
  const draft = recipe([flour], [['Serve with almonds.'], ['Mix in the almonds.']]);
  draft.ingredients.push(addedIngredient(draft, 'new-1'));
  draft.edits = { 'new-1': { quantity: '1', unit: 'cup', name: 'almonds' } };
  assert.deepEqual(listed(draft), [['almonds'], ['1 cup almonds']]);
});

test('a step that dusts with and mixes in one ingredient shows the amount once, where it is mixed in', () => {
  const draft = recipe([flour], [['Wait.']]);
  draft.steps[0].words = 'Dust the board with flour, then mix in the flour.';
  assert.deepEqual(cooked(draft), [{ says: 'Dust the board with flour, then mix in [2 cups] flour.', uses: ['2 cups flour'] }]);
});

test('dusting with two things measures neither', () => {
  const draft = recipe([flour, [1, 'cup', 'cocoa']], [['Wait.']]);
  draft.steps[0].words = 'Dust the pan with flour and cocoa.';
  assert.deepEqual(cooked(draft), [{ says: 'Dust the pan with flour and cocoa.', uses: ['flour', 'cocoa'] }]);
});

test('renaming one ingredient to another\'s name adds no second row to a step', () => {
  const draft = recipe([flour, [1, 'cup', 'sugar']], [['Add the flour.', [[0, 1]]]]);
  draft.edits = { i1: { name: 'flour' } };
  assert.deepEqual(listed(draft), [['2 cups flour']]);
});

test('a part named for one thing in a list leaves the next one unmeasured', () => {
  for (const words of ['Add half the cocoa and flour.', 'Add a cup each of cocoa and flour.']) {
    const draft = recipe([flour, [1, 'cup', 'cocoa']], [['Wait.']]);
    draft.steps[0].words = words;
    assert.ok(listed(draft)[0].includes('flour'), words);
  }
});
