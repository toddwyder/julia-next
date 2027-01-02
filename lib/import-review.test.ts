import assert from 'node:assert/strict';
import test from 'node:test';

import { amountText, editedReading, holdsFigure, openedNote, fieldsToKeep, importProblem, missingNote, parseAmount, readingAnswer, readingText, shareWords } from './import-review.ts';
import type { Reading } from './recipe-reading/shape.js';

const FILLED = { title: ' Lantern Bean Stew ', yield: '4 servings', totalMinutes: '45', ingredients: '2 cups beans\r\n1 onion\r\n', steps: 'Simmer.' };
const form = (changes: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ ...FILLED, ...changes })) data.set(name, value);
  return data;
};
const DRAFT = { title: 'Stew', ingredients: '1 onion', steps: 'Simmer.', yield: '4', totalMinutes: 45, source: '', leftOut: [] };

test('the form becomes the fields to store, and a blank fact is left out', () => {
  assert.deepEqual(fieldsToKeep(form({ source: 'https://kitchen.example/stew' })), { fields: {
    title: 'Lantern Bean Stew', ingredients: '2 cups beans\n1 onion', steps: 'Simmer.', yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew',
  } });
  assert.deepEqual(Object.keys(fieldsToKeep(form({ yield: ' ', totalMinutes: '' })).fields!), ['title', 'ingredients', 'steps']);
  assert.equal(fieldsToKeep(form({ totalMinutes: '45 min' })).fields!.totalMinutes, 45);
});

test('Keep needs a title, something to cook, and a time that is a number of minutes', () => {
  assert.equal(fieldsToKeep(form({ title: '  ' })).problem!.field, 'title');
  assert.equal(fieldsToKeep(form({ ingredients: '', steps: ' \n' })).problem!.field, 'ingredients');
  for (const totalMinutes of ['an hour', '0', '1.5', '-5', '999999']) assert.equal(fieldsToKeep(form({ totalMinutes })).problem!.field, 'totalMinutes', totalMinutes);
  assert.equal(fieldsToKeep(form({ yield: 'x'.repeat(201) })).problem!.field, 'yield');
});

test('an empty half is asked about and still keepable', () => {
  assert.equal(fieldsToKeep(form()).ask, undefined);
  for (const field of ['ingredients', 'steps'] as const) {
    const checked = fieldsToKeep(form({ [field]: ' ' }));
    assert.equal(checked.ask!.field, field);
    assert.equal(checked.fields![field], '');
  }
});

test('the web link can be typed without https, corrected or left blank, and nothing else passes for one', () => {
  assert.equal(fieldsToKeep(form({ source: 'kitchen.example/stew' })).fields!.source, 'https://kitchen.example/stew');
  assert.equal('source' in fieldsToKeep(form({ source: ' ' })).fields!, false);
  for (const source of ['grandma', 'the blue book', 'javascript:alert(1)', 'ftp://kitchen.example/stew']) assert.equal(fieldsToKeep(form({ source })).problem!.field, 'source', source);
});

test('the note names only what is missing', () => {
  assert.equal(missingNote(DRAFT), '');
  assert.equal(missingNote({ ...DRAFT, yield: '', totalMinutes: null }), 'Julia did not find how many it serves or the total time. Add what you know, and leave the rest blank.');
  assert.match(missingNote({ ...DRAFT, unsure: true }), /Look through Left out/);
  assert.match(missingNote({ ...DRAFT, ingredients: '', steps: '' }), /Left out/);
});

test('only a page Julia opened and could not use leads to pasting; any other link stays to be checked', () => {
  for (const status of ['blocked', 'no-recipe']) {
    assert.equal(importProblem(status).paste, true, status);
    assert.match(importProblem(status).how, /paste it here/);
  }
  for (const status of ['empty', 'offline', 'bad-address', 'failed', 'not-found', 'unreachable', 'timeout', 'not-a-page', 'something new']) assert.equal(importProblem(status).paste, false, status);
});

const SENT = { ingredients: '1 onion', steps: 'Simmer.' };
const READING: Reading = { version: 1, ingredients: [{ id: 'i1', line: 0, quantity: 2, unit: null, name: 'onion', notes: null }], steps: [{ line: 0, uses: [] }] };

test('the AI is given the two boxes exactly as they would be kept', () => {
  assert.deepEqual(readingText(form()), { ingredients: '2 cups beans\n1 onion', steps: 'Simmer.' });
  const fields = fieldsToKeep(form()).fields!;
  assert.deepEqual(readingText(form()), { ingredients: fields.ingredients, steps: fields.steps });
});

test('a good answer is a reading with its flags worked out on this side', () => {
  const answer = readingAnswer(200, { reading: READING, flags: [] }, SENT);
  assert.deepEqual(answer.flags, [{ list: 'ingredients', line: 0, text: 'The amount 2 is not written in this line.' }]);
  assert.equal(answer.standIn, false);
});

test('every failed answer comes to a plain sentence that names the HTTP status', () => {
  for (const [status, body, said] of [
    [401, null, 'Julia needs you to sign in again before the AI can read this. (HTTP 401)'],
    [403, null, 'This account may not have recipes read. (HTTP 403)'],
    [503, { message: 'The AI said it is busy.' }, 'The AI said it is busy. (HTTP 503)'],
    [504, null, 'The AI reading did not work. (HTTP 504)'],
    [404, { message: 4 }, 'The AI reading did not work. (HTTP 404)'],
    [200, null, 'The server\'s answer did not match the recipe, so none of it was used. (HTTP 200)'],
    [200, { reading: { ...READING, steps: [] } }, 'The server\'s answer did not match the recipe, so none of it was used. (HTTP 200)'],
  ] as [number, unknown, string][]) assert.deepEqual(readingAnswer(status, body, SENT), { problem: said });
});

test('a share is said in words', () => {
  assert.deepEqual([1, 0.5, null, 0.25].map(shareWords), ['uses all', 'uses half', 'no amount given', 'uses ¼ of it']);
});

const AI_TEXT = '1/3 cup sour cream or yogurt\nFor the top:';
const AI_READING: Reading = { version: 1, ingredients: [
  { id: 'i1', line: 0, quantity: 0.333, unit: 'cup', name: 'sour cream', notes: 'or yogurt', icon: null },
  { id: 'i2', line: 1, quantity: null, unit: null, name: 'For the top', notes: 'heading' },
], steps: [{ line: 0, uses: [{ ingredientId: 'i1', share: 1 }] }] };

test('an amount is shown as the recipe page shows it, and read back from what was typed', () => {
  assert.equal(amountText(null), '');
  assert.equal(amountText(0.333), '⅓');
  assert.equal(amountText(1.5), '1½');
  assert.equal(amountText(1200), '1,200');
  for (const [typed, quantity] of [['', null], ['  ', null], ['2', 2], ['.5', 0.5], ['2.5', 2.5], ['1/2', 0.5], ['1 1/2', 1.5], ['1-1/2', 1.5], ['1½', 1.5], ['¾', 0.75], ['1,200', 1200]] as [string, number | null][]) {
    assert.equal(parseAmount(typed), quantity, typed);
  }
  for (const typed of ['two', '0', '-1', '1/0', '1,5', '2-3', '2 cups']) assert.equal(parseAmount(typed), undefined, typed);
});

test('the owner\'s changes are what the reading becomes, and what was not touched is left exactly as read', () => {
  assert.deepEqual(editedReading(AI_READING, {}, AI_TEXT), { reading: AI_READING, ingredients: AI_TEXT, badAmounts: [], unnamed: [] });
  const { reading, badAmounts } = editedReading(AI_READING, { i1: { quantity: '1/2', unit: ' ', name: ' crème fraîche ', icon: 'white-sugar' } }, AI_TEXT);
  assert.deepEqual(reading.ingredients[0], { id: 'i1', line: 0, quantity: 0.5, unit: null, name: 'crème fraîche', notes: 'or yogurt', icon: 'white-sugar' });
  assert.equal(reading.ingredients[1], AI_READING.ingredients[1]);
  assert.equal(reading.steps, AI_READING.steps);
  assert.deepEqual(badAmounts, []);
  // Retyping the shown amount does not turn a rounded third into another number.
  assert.equal(editedReading(AI_READING, { i1: { quantity: '⅓' } }, AI_TEXT).reading.ingredients[0].quantity, 0.333);
});

test('the basket is a choice of its own, and words that are not an amount are pointed at', () => {
  const pictured = editedReading(AI_READING, { i1: { icon: 'white-sugar' } }, AI_TEXT).reading;
  assert.equal(editedReading(pictured, { i1: { icon: null } }, AI_TEXT).reading.ingredients[0].icon, null);
  assert.deepEqual(editedReading(AI_READING, { i1: { quantity: 'lots' } }, AI_TEXT).badAmounts, ['i1']);
});

// The note under the boxes (JUL-549). Every line here is invented.
const oneLine = (line: string, ingredient: Partial<Reading['ingredients'][number]>) => ({ line, reading: {
  version: 1 as const, steps: [], ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'sugar', notes: null, icon: null, ...ingredient }],
} });

test('the note a screen opens keeps the words no box holds, and no joining or unit word', () => {
  for (const [line, ingredient, note] of [
    ['1 cup/200g sugar', { notes: '200g' }, '200g'],
    ['1 cup of the sugar', {}, null],
    ['2 Tbsp or 30 grams of brown sugar', { unit: 'tablespoon', quantity: 2, notes: '30 g' }, '30 g, brown'],
    ['5 tbsp cornflour', { unit: 'tablespoon', name: 'cornstarch' }, 'cornflour'],
    ['2 trimmed green onions', { unit: null, name: 'scallion', notes: 'trimmed' }, 'trimmed, green onions'],
    ['3 cloves of garlic', { unit: 'clove', name: 'garlic' }, null],
    ['4 cherries', { unit: null, name: 'cherry' }, null],
  ] as const) assert.equal(openedNote(oneLine(line, ingredient).reading.ingredients[0], line), note, line);
  assert.deepEqual(['200g', 'about ½', 'one large', null].map(holdsFigure), [true, true, false, false]);
});

test('a changed line is what the boxes say, and one nobody changed keeps its words and note', () => {
  const { line, reading } = oneLine('1 cup/200g golden sugar', { notes: '200g' });
  const both = editedReading(reading, { i1: { quantity: '2', notes: '400g' } }, line);
  assert.equal(both.ingredients, '2 cups sugar, 400g');
  assert.equal(both.reading.ingredients[0].notes, '400g');
  // The note left alone is saved as it was shown, the line's own word with it.
  assert.equal(editedReading(reading, { i1: { quantity: '2' } }, line).ingredients, '2 cups sugar, 200g, golden');
  // Nothing different in any box, or only the icon: not a letter changes.
  for (const edit of [{ quantity: '1', notes: '200g, golden' }, { icon: 'white-sugar' }]) {
    const same = editedReading(reading, { i1: edit }, line);
    assert.equal(same.ingredients, line);
    assert.equal(same.reading.ingredients[0].notes, '200g');
  }
  assert.deepEqual(editedReading(reading, { i1: { name: ' ' } }, line).unnamed, ['i1']);
  assert.equal(editedReading(reading, { i1: { notes: 'heading' } }, line).reading.ingredients[0].notes, 'Heading');
});
