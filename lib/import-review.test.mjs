import assert from 'node:assert/strict';
import test from 'node:test';

import { fieldsToKeep, importProblem, missingNote } from './import-review.js';

const FILLED = { title: ' Lantern Bean Stew ', yield: '4 servings', totalMinutes: '45', ingredients: '2 cups beans\r\n1 onion\r\n', steps: 'Simmer.' };
const form = changes => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ ...FILLED, ...changes })) data.set(name, value);
  return data;
};
const DRAFT = { title: 'Stew', ingredients: '1 onion', steps: 'Simmer.', yield: '4', totalMinutes: 45, source: '', leftOut: [] };

test('the form becomes the fields to store, and a blank fact is left out', () => {
  assert.deepEqual(fieldsToKeep(form(), 'https://kitchen.example/stew'), { fields: {
    title: 'Lantern Bean Stew', ingredients: '2 cups beans\n1 onion', steps: 'Simmer.', yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew',
  } });
  assert.deepEqual(Object.keys(fieldsToKeep(form({ yield: ' ', totalMinutes: '' }), '').fields), ['title', 'ingredients', 'steps']);
  assert.equal(fieldsToKeep(form({ totalMinutes: '45 min' }), '').fields.totalMinutes, 45);
});

test('Keep needs a title, something to cook, and a time that is a number of minutes', () => {
  assert.equal(fieldsToKeep(form({ title: '  ' }), '').problem.field, 'title');
  assert.equal(fieldsToKeep(form({ ingredients: '', steps: ' \n' }), '').problem.field, 'ingredients');
  for (const steps of ['', 'Simmer.']) assert.ok(fieldsToKeep(form({ ingredients: steps ? '' : '1 onion', steps }), '').fields);
  for (const totalMinutes of ['an hour', '0', '1.5', '-5', '999999']) assert.equal(fieldsToKeep(form({ totalMinutes }), '').problem.field, 'totalMinutes', totalMinutes);
  assert.equal(fieldsToKeep(form({ yield: 'x'.repeat(201) }), '').problem.field, 'yield');
});

test('the note names only what is missing', () => {
  assert.equal(missingNote(DRAFT), '');
  assert.equal(missingNote({ ...DRAFT, yield: '', totalMinutes: null }), 'Julia did not find how many it serves or the total time. Add what you know, and leave the rest blank.');
  assert.match(missingNote({ ...DRAFT, ingredients: '', steps: '' }), /Left out/);
});

test('a refused link leads to pasting; a mistyped one or a lost connection does not', () => {
  for (const status of ['blocked', 'no-recipe', 'not-found', 'unreachable', 'timeout', 'not-a-page']) {
    assert.equal(importProblem(status).paste, true, status);
    assert.match(importProblem(status).how, /paste it here/);
  }
  for (const status of ['empty', 'offline', 'bad-address', 'failed', 'something new']) assert.equal(importProblem(status).paste, false, status);
});
