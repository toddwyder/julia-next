import assert from 'node:assert/strict';
import test from 'node:test';

import { fieldsToKeep } from './import-review.ts';
import { readRecipePage } from './recipe-import.js';
import { recipeRecord } from './recipe-record.js';

// What a source stated about a recipe and the saved fields lack, so that an import cannot
// quietly lose a fact again (JUL-538).
type Facts = { yield?: unknown; totalMinutes?: unknown; source?: unknown };
const FACTS = [['totalMinutes', 'time'], ['yield', 'servings'], ['source', 'link']] as const;
const droppedFacts = (stated: Facts, saved: Facts): string[] =>
  FACTS.filter(([field]) => stated[field] && !saved[field]).map(([, name]) => name);

const PAGE = 'https://kitchen.example/lantern-stew';
const invented = (facts: object) => `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Recipe', name: 'Lantern Bean Stew',
  recipeIngredient: ['2 cups beans', '1 onion'], recipeInstructions: ['Simmer the beans.'], ...facts,
})}</script>`;

/** The draft read from a page, kept as the review screen keeps it: each box as it is first filled. */
function imported(facts: object) {
  const read = readRecipePage(invented(facts), PAGE);
  assert.equal(read.kind, 'recipe');
  const draft = (read as unknown as { draft: Record<string, string | number | null> }).draft;
  const form = new FormData();
  for (const box of ['title', 'yield', 'totalMinutes', 'ingredients', 'steps', 'source']) form.set(box, String(draft[box] ?? ''));
  const kept = fieldsToKeep(form);
  assert.ok(kept.fields, 'the review would not keep it');
  return { draft, saved: recipeRecord('r1', kept.fields, '2027-01-01T00:00:00.000Z') };
}

test('an import saves every time, servings and link its page states', () => {
  for (const facts of [
    { totalTime: 'PT25M', recipeYield: '4 servings' },
    { totalTime: 'PT1H30M', recipeYield: '24' },
    { prepTime: 'PT10M', cookTime: 'PT35M' },
  ]) {
    const { draft, saved } = imported(facts);
    assert.ok(draft.totalMinutes && draft.source, 'the page states a time and has a link');
    assert.deepEqual(droppedFacts(draft, saved), []);
  }
});

test('a fact stated and not saved is named', () => {
  const { draft, saved } = imported({ totalTime: 'PT25M', recipeYield: '4 servings' });
  const { totalMinutes: _time, yield: made, source, ...bare } = saved;
  assert.deepEqual(droppedFacts(draft, bare), ['time', 'servings', 'link']);
  assert.deepEqual(droppedFacts(draft, { ...bare, yield: made, source }), ['time']);
  assert.deepEqual(droppedFacts({}, bare), []);
});
