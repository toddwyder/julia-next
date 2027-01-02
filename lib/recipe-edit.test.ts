import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addedIngredient, addedStep, draftOf, fieldsToSave, type Draft, type Fields } from './recipe-edit.ts';
import { writtenCookStep, cookableSteps } from './recipe-display.js';
import { recipeRecord } from './recipe-record.js';
import type { ReadStep } from './recipe-reading/shape.js';
import { SAMPLE_ANSWER, SAMPLE_RECIPE, TOFFEE_ANSWER, TOFFEE_RECIPE } from './recipe-reading/stand-in.js';

const opened = (recipe = SAMPLE_RECIPE, answer = SAMPLE_ANSWER) =>
  draftOf(recipe.title, { ingredients: recipe.ingredients, steps: recipe.steps, reading: { version: 1, ...structuredClone(answer) } as never });

function saved(draft: Draft): Fields {
  const checked = fieldsToSave(draft);
  assert.ok('fields' in checked, JSON.stringify(checked));
  // The library takes only a reading that answers for these very words.
  recipeRecord('r1', checked.fields, '2026-12-27T00:00:00.000Z');
  return checked.fields;
}

const uses = (fields: Fields) => fields.reading!.steps.map((step: ReadStep) => step.uses.map((use: ReadStep['uses'][number]) => [use.ingredientId, use.share]));
const originalUses = (answer = SAMPLE_ANSWER) => answer.steps.map((step: ReadStep) => step.uses.map((use: ReadStep['uses'][number]) => [use.ingredientId, use.share]));

/** Each step as cook mode says it, with the amounts in it. */
const cooked = (fields: Fields) => cookableSteps({ kind: 'written', steps: fields.steps }).map((step: { id: string; instruction: string }) =>
  writtenCookStep({ kind: 'written', ...fields }, step).pieces.map((piece: { text?: string; amount?: string }) => piece.amount ?? piece.text).join('|'));

test('a recipe saved untouched is the same words and reading', () => {
  const fields = saved(opened());
  assert.equal(fields.ingredients, SAMPLE_RECIPE.ingredients);
  assert.equal(fields.steps, SAMPLE_RECIPE.steps);
  assert.deepEqual(uses(fields), originalUses());
});

test('blank lines stay where they were', () => {
  const draft = draftOf('Toast', { ingredients: 'bread\n\nbutter\n', steps: '  Toast it.\n\nButter it.' });
  assert.deepEqual(saved(draft), { title: 'Toast', ingredients: 'bread\n\nbutter\n', steps: '  Toast it.\n\nButter it.' });
});

test('a changed ingredient is rewritten, and the others keep their words', () => {
  const draft = opened();
  draft.edits = { i2: { quantity: '3/4', unit: 'tablespoon', name: 'caster sugar' } };
  const lines = saved(draft).ingredients.split('\n');
  assert.equal(lines[1], '¾ tablespoon caster sugar');
  assert.equal(lines[0], '1 cup unsalted butter, softened');
  assert.match(cooked(saved(draft))[0], /⅜ tablespoon/);
});

test('renaming an ingredient the steps still call by its old name keeps it in those steps', () => {
  const draft = opened();
  draft.edits = { i4: { name: 'spelt' } };
  draft.steps[2].words = 'Dust the surface with flour and roll it out.';
  assert.deepEqual(uses(saved(draft)), originalUses());
});

test('a step that stops naming an ingredient stops using it, and one that starts has it', () => {
  const draft = opened(TOFFEE_RECIPE, TOFFEE_ANSWER);
  draft.steps[1].words = 'Whisk the all-purpose flour with the olive oil.';
  draft.steps[2].words = 'Scatter over the baking soda.';
  const after = uses(saved(draft));
  assert.deepEqual(after[1], [['i3', 1], ['i5', 1]]);
  assert.deepEqual(after[2], [['i4', 1]]);
});

test('a new ingredient gets its amount in the step that names it, and a basket until an icon matches', () => {
  const draft = opened();
  const row = addedIngredient(draft, 'new-1');
  draft.ingredients.push(row);
  draft.edits = { 'new-1': { quantity: '2', unit: 'teaspoon', name: 'vanilla' } };
  draft.steps.push({ ...addedStep('new-2'), words: 'Stir in the vanilla.' });
  const fields = saved(draft);
  assert.equal(fields.ingredients.split('\n').at(-1), '2 teaspoons vanilla');
  assert.equal(cooked(fields).at(-1), 'Stir in |2 teaspoons|vanilla.');
  assert.equal(fields.reading!.ingredients.at(-1)!.icon, null);
});

test('a removed ingredient leaves the steps and the words', () => {
  const draft = opened();
  draft.ingredients = draft.ingredients.filter(row => row.words !== '1/2 cup sugar');
  const fields = saved(draft);
  assert.doesNotMatch(fields.ingredients, /^1\/2 cup sugar/m);
  assert.ok(!uses(fields).flat().some(([id]) => id === 'i2'));
});

test('what cannot be saved is said plainly', () => {
  const draft = opened();
  assert.deepEqual(fieldsToSave({ ...draft, title: ' ' }), { problem: 'A recipe needs a title.' });
  assert.match((fieldsToSave({ ...draft, edits: { i1: { quantity: 'lots' } } }) as { problem: string }).problem, /not a number/);
  assert.match((fieldsToSave({ ...draft, edits: { i1: { name: '' } } }) as { problem: string }).problem, /needs a name/);
});

test('a unit typed with no amount stays in the line', () => {
  const draft = opened();
  draft.edits = { i5: { quantity: '', unit: 'pinch' } };
  assert.equal(saved(draft).ingredients.split('\n')[4], 'pinch salt');
});

/** Toast with flour, read so that only the step that stirs it in uses it. */
const floured = (steps: string, uses: number[]) => draftOf('Flour', {
  ingredients: '1 cup flour',
  steps,
  reading: {
    version: 1,
    ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes: null, icon: null }],
    steps: steps.split('\n').map((_, line) => ({ line, uses: uses.includes(line) ? [{ ingredientId: 'i1', share: 1 }] : [] })),
  },
});

test('a step rewritten to dust with an ingredient loses the whole amount it had', () => {
  const draft = floured('Stir in the flour.', [0]);
  draft.steps[0].words = 'Dust the pan with flour.';
  const fields = saved(draft);
  assert.deepEqual(uses(fields), [[['i1', null]]]);
  assert.deepEqual(cooked(fields), ['Dust the pan with flour.']);
});

test('a new ingredient gives its amount to the step that uses it, not to an earlier dusting', () => {
  const draft = draftOf('Bread', { ingredients: 'salt', steps: 'Lightly dust the surface with flour.\nStir in 1 cup flour.', reading: {
    version: 1,
    ingredients: [{ id: 'i1', line: 0, quantity: null, unit: null, name: 'salt', notes: null, icon: null }],
    steps: [{ line: 0, uses: [] }, { line: 1, uses: [] }],
  } });
  draft.ingredients.push(addedIngredient(draft, 'new-1'));
  draft.edits = { 'new-1': { quantity: '1', unit: 'cup', name: 'flour' } };
  assert.deepEqual(uses(saved(draft)), [[['new-1', null]], [['new-1', 1]]]);
});

test('renaming an ingredient to what a step already calls it links the step', () => {
  const draft = floured('Mix the spelt.', []);
  draft.edits = { i1: { name: 'spelt' } };
  const fields = saved(draft);
  assert.deepEqual(uses(fields), [[['i1', 1]]]);
  assert.deepEqual(cooked(fields), ['Mix |1 cup|spelt.']);
});

test('a sentence added beside an unchanged one leaves the amount where it was', () => {
  const draft = floured('Stir in the flour.', [0]);
  draft.steps[0].words = 'Heat the oven. Stir in the flour.';
  assert.deepEqual(uses(saved(draft)), [[['i1', 1]]]);
});

test('a rewritten step lists what it uses in the order it did', () => {
  const draft = opened();
  draft.steps[0].words = 'Beat the butter with half the sugar until very pale.';
  assert.deepEqual(uses(saved(draft))[0], [['i1', 1], ['i2', 0.5]]);
});

test('changing only the title keeps servings said in words, and entering another number keeps the words around it', () => {
  const draft = draftOf('Toast', { ingredients: 'bread', steps: 'Toast it.', yield: 'Serves four' });
  assert.equal(draft.servings, '4');
  draft.title = 'Buttered toast';
  assert.equal(saved(draft).yield, 'Serves four');
  assert.equal(saved({ ...draft, servings: '6' }).yield, 'Serves 6');
});

test('a corrected amount and note are written as typed, and an untouched neighbour keeps its words and note (JUL-549)', () => {
  const draft = draftOf('Cake', { ingredients: '1 cup/200g golden sugar\n2 heaped cups/250g flour', steps: 'Mix.', reading: { version: 1, ingredients: [
    { id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'sugar', notes: '200g' },
    { id: 'i2', line: 1, quantity: 2, unit: 'cup', name: 'flour', notes: '250g' },
  ], steps: [{ line: 0, uses: [] }] } });
  draft.edits = { i1: { quantity: '2', notes: '400g' } };
  const fields = saved(draft);
  assert.equal(fields.ingredients, '2 cups sugar, 400g\n2 heaped cups/250g flour');
  assert.deepEqual(fields.reading!.ingredients.map(one => one.notes), ['400g', '250g']);
});
