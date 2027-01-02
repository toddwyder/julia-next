import assert from 'node:assert/strict';
import test from 'node:test';

import { amountText, editedReading, fieldsToKeep, importProblem, missingNote, parseAmount, readingAnswer, readingText, shareWords } from './import-review.ts';
import { draftOf, fieldsToSave } from './recipe-edit.ts';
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
  assert.deepEqual(editedReading(AI_READING, {}), { reading: AI_READING, badAmounts: [], ingredients: '' });
  const { reading, badAmounts } = editedReading(AI_READING, { i1: { quantity: '1/2', unit: ' ', name: ' crème fraîche ', icon: 'white-sugar' } });
  assert.deepEqual(reading.ingredients[0], { id: 'i1', line: 0, quantity: 0.5, unit: null, name: 'crème fraîche', notes: 'or yogurt', icon: 'white-sugar' });
  assert.equal(reading.ingredients[1], AI_READING.ingredients[1]);
  assert.equal(reading.steps, AI_READING.steps);
  assert.deepEqual(badAmounts, []);
  // Retyping the shown amount does not turn a rounded third into another number.
  assert.equal(editedReading(AI_READING, { i1: { quantity: '⅓' } }).reading.ingredients[0].quantity, 0.333);
});

test('the basket is a choice of its own, and words that are not an amount are pointed at', () => {
  const pictured = editedReading(AI_READING, { i1: { icon: 'white-sugar' } }).reading;
  assert.equal(editedReading(pictured, { i1: { icon: null } }).reading.ingredients[0].icon, null);
  assert.deepEqual(editedReading(AI_READING, { i1: { quantity: 'lots' } }).badAmounts, ['i1']);
});

test('a corrected amount takes the old amount\'s other measure out of the note, and nothing else', () => {
  const noted = (quantity: number, unit: string | null, notes: string, edit: { quantity?: string; unit?: string; name?: string }) => editedReading(
    { version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name: 'flour', notes }], steps: [] }, { i: edit },
  ).reading.ingredients[0].notes;
  assert.equal(noted(1, 'cup', '120 g', { quantity: '2' }), null);
  assert.equal(noted(8, 'ounce', '225g', { quantity: '12' }), null);
  assert.equal(noted(1, 'cup', '120 g', { unit: 'tablespoon' }), null);
  assert.equal(noted(150, 'g', '1 cup plus 2 tbsp', { quantity: '200' }), null);
  assert.equal(noted(1, 'cup', '240 ml / 120 g, sifted', { quantity: '2' }), 'sifted');
  assert.equal(noted(1, 'cup', 'loosely packed (1/2 ounce; 15 g), chopped', { quantity: '2' }), 'loosely packed, chopped');
  assert.equal(noted(1, 'cup', '240ml/120 g', { quantity: '2' }), null);
  // A range goes where it says the old amount again: at its low, its high, or as the row's own.
  for (const again of ['to 2 cups', '240–480 ml', '(1 to 2 cups)', 'to 2 cups (240–480 ml)', '120–240 ml']) {
    assert.equal(noted(1, 'cup', again, { quantity: '3' }), null, again);
  }
  // A size of one tin, what the recipe adds, a choice, a share, another range and words all stay.
  assert.equal(noted(2, 'can', '14-oz', { quantity: '3' }), '14-oz');
  for (const kept of ['plus 2 tbsp for the top', '2 tbsp', '2 tbsp/30g', 'or 1/2 cup sour cream', 'half for the sauce', '2–3 tbsp', '2 or 3 tbsp', 'from 1 to 2 cups', 'from one 14 oz can', 'sifted, room temperature']) {
    assert.equal(noted(1, 'cup', kept, { quantity: '2' }), kept, kept);
  }
  // No correction of the amount, no change to the note.
  assert.equal(noted(1, 'cup', '120 g', { name: 'rye flour' }), '120 g');
  assert.equal(noted(1, 'cup', '120 g', { quantity: '1', unit: 'cups' }), '120 g');
});

// Each invented line: what was read of it, what is typed, and the line and note both ways of saving give.
const CORRECTED: [string, number, string | null, string, string | null, string, string, string | null][] = [
  ['1 cup stock (240 ml), chilled', 1, 'cup', 'stock', '240 ml chilled', '2', '2 cups stock, chilled', 'chilled'],
  // A bare amount after "or" is left: it must only not be harmed.
  ['1 cup flour or 125 g', 1, 'cup', 'flour', 'or 125 g', '2', '2 cups flour or 125 g', 'or 125 g'],
  ['1 cup flour or 100 g oats', 1, 'cup', 'flour', 'or 100 g oats', '2', '2 cups flour or 100 g oats', 'or 100 g oats'],
  ['1 lb 4 oz carrots, peeled', 1, 'pound', 'carrots', '4 oz, peeled', '2', '2 pounds carrots, peeled', 'peeled'],
  ['1–2 onions', 1, null, 'onions', 'to 2', '3', '3 onions', null],
  ['1 stick (113 g) butter', 1, 'stick', 'butter', '113 g', '2', '2 sticks butter', null],
  ['125 g flour, plus 20 g (2 tbsp) for dusting', 125, 'g', 'flour', 'plus 20 g (2 tbsp) for dusting', '250', '250 g flour, plus 20 g (2 tbsp) for dusting', 'plus 20 g (2 tbsp) for dusting'],
  ['1 cup flour, divided into 60 g, 60 g', 1, 'cup', 'flour', 'divided into 60 g, 60 g', '2', '2 cups flour, divided into 60 g, 60 g', 'divided into 60 g, 60 g'],
  // The reading missed "sifted twice", and the line keeps it.
  ['1 cup flour, sifted twice', 1, 'cup', 'flour', null, '2', '2 cups flour, sifted twice', null],
  ['2 cans of beans (14 oz each)', 2, 'can', 'beans', '14 oz each', '3', '3 cans of beans (14 oz each)', '14 oz each'],
];

test('a corrected line says the new amount and keeps the recipe\'s words, from the review and from Edit alike', () => {
  const untouched = { id: 'n', line: 1, quantity: 1, unit: null, name: 'lime', notes: '30 g' };
  for (const [line, quantity, unit, name, notes, typed, corrected, note] of CORRECTED) {
    const text = `${line}\n1 lime (30 g)`;
    const reading: Reading = { version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name, notes }, untouched], steps: [{ line: 0, uses: [] }] };
    const edits = { i: { quantity: typed } };
    const review = editedReading(reading, edits, text);
    assert.equal(review.ingredients, `${corrected}\n1 lime (30 g)`, line);
    assert.equal(review.reading.ingredients[0].notes, note, line);
    assert.equal(review.reading.ingredients[1], untouched);
    const saved = fieldsToSave({ ...draftOf('Invented', { ingredients: text, steps: 'Mix.', reading }), edits });
    assert.ok('fields' in saved, line);
    assert.equal(saved.fields.ingredients, review.ingredients, line);
    assert.deepEqual(saved.fields.reading!.ingredients, review.reading.ingredients, line);
  }
});

test('a corrected unit, an emptied amount and then a new one, and a new name each reach the line', () => {
  const corrected = (line: string, quantity: number | null, unit: string | null, edit: { quantity?: string; unit?: string; name?: string }) =>
    editedReading({ version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name: 'flour', notes: null }], steps: [] }, { i: edit }, line).ingredients;
  assert.equal(corrected('1 cup (120 g) flour', 1, 'cup', { unit: 'tablespoon' }), '1 tablespoon flour');
  const emptied = corrected('1 cup (120 g) flour', 1, 'cup', { quantity: '' });
  assert.equal(emptied, 'cup flour');
  assert.equal(corrected(emptied, null, 'cup', { quantity: '3' }), '3 cups flour');
  assert.equal(corrected('1 cup flour, for the top', 1, 'cup', { name: 'rye flour' }), '1 cup rye flour, for the top');
  // A figure that went from the line goes from the note, however the reading joined it there.
  for (const [line, notes] of [['1 cup flour (120 g; 4 oz)', '120 g or 4 oz'], ['1 cup / 120 g flour', 'or 120 g']]) {
    const kept = editedReading({ version: 1, ingredients: [{ id: 'i', line: 0, quantity: 1, unit: 'cup', name: 'flour', notes }], steps: [] }, { i: { quantity: '2' } }, line);
    assert.equal(kept.ingredients, '2 cups flour', line);
    assert.equal(kept.reading.ingredients[0].notes, null, line);
  }
});

