import assert from 'node:assert/strict';
import test from 'node:test';

import { fieldsToKeep, importProblem, missingNote, readingAnswer, readingText, shareWords } from './import-review.js';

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

const SENT = { ingredients: '1 onion', steps: 'Simmer.' };
const READING = { version: 1, ingredients: [{ id: 'i1', line: 0, quantity: 2, unit: null, name: 'onion', notes: null }], steps: [{ line: 0, uses: [] }] };

test('the AI is given the two boxes exactly as they would be kept', () => {
  assert.deepEqual(readingText(form()), { ingredients: '2 cups beans\n1 onion', steps: 'Simmer.' });
  const { fields } = fieldsToKeep(form());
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
  ]) assert.deepEqual(readingAnswer(status, body, SENT), { problem: said });
});

test('a share is said in words', () => {
  assert.deepEqual([1, 0.5, null, 0.25].map(shareWords), ['uses all', 'uses half', 'no amount given', 'uses ¼ of it']);
});
