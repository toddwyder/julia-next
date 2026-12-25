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
  assert.deepEqual(fieldsToKeep(form({ source: 'https://kitchen.example/stew' })), { fields: {
    title: 'Lantern Bean Stew', ingredients: '2 cups beans\n1 onion', steps: 'Simmer.', yield: '4 servings', totalMinutes: 45, source: 'https://kitchen.example/stew',
  } });
  assert.deepEqual(Object.keys(fieldsToKeep(form({ yield: ' ', totalMinutes: '' })).fields), ['title', 'ingredients', 'steps']);
  assert.equal(fieldsToKeep(form({ totalMinutes: '45 min' })).fields.totalMinutes, 45);
});

test('Keep needs a title, something to cook, and a time that is a number of minutes', () => {
  assert.equal(fieldsToKeep(form({ title: '  ' })).problem.field, 'title');
  assert.equal(fieldsToKeep(form({ ingredients: '', steps: ' \n' })).problem.field, 'ingredients');
  for (const totalMinutes of ['an hour', '0', '1.5', '-5', '999999']) assert.equal(fieldsToKeep(form({ totalMinutes })).problem.field, 'totalMinutes', totalMinutes);
  assert.equal(fieldsToKeep(form({ yield: 'x'.repeat(201) })).problem.field, 'yield');
});

test('an empty half is asked about and still keepable', () => {
  assert.equal(fieldsToKeep(form()).ask, undefined);
  for (const field of ['ingredients', 'steps']) {
    const checked = fieldsToKeep(form({ [field]: ' ' }));
    assert.equal(checked.ask.field, field);
    assert.equal(checked.fields[field], '');
  }
});

test('the web link can be typed without https, corrected or left blank, and nothing else passes for one', () => {
  assert.equal(fieldsToKeep(form({ source: 'kitchen.example/stew' })).fields.source, 'https://kitchen.example/stew');
  assert.equal('source' in fieldsToKeep(form({ source: ' ' })).fields, false);
  for (const source of ['grandma', 'the blue book', 'javascript:alert(1)', 'ftp://kitchen.example/stew']) assert.equal(fieldsToKeep(form({ source })).problem.field, 'source', source);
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
