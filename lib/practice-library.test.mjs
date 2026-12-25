import assert from 'node:assert/strict';
import test from 'node:test';

import { keepPracticeRecipe, PRACTICE_KEY, readPracticeRecipes } from './practice-library.js';

// The browser's Storage, reduced to what the practice library uses.
function storage(stored) {
  const entries = new Map(stored === undefined ? [] : [[PRACTICE_KEY, stored]]);
  return { getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); }, keys: () => [...entries.keys()] };
}
const FIELDS = { title: 'Lantern Bean Stew', ingredients: '2 cups beans', steps: 'Simmer.', yield: '4 servings', totalMinutes: 25, source: 'https://kitchen.example/stew' };

test('a kept recipe reads back whole, under a key sign-in never moves', () => {
  const browser = storage();
  const kept = keepPracticeRecipe(browser, 'r1', FIELDS, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(kept, { id: 'r1', ...FIELDS, createdAt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(readPracticeRecipes(browser), [kept]);
  assert.deepEqual(browser.keys(), ['julia.practice-library.v1']);
});

test('keeping the same id twice keeps the first recipe only; another id is another recipe', () => {
  const browser = storage();
  const first = keepPracticeRecipe(browser, 'r1', FIELDS);
  assert.deepEqual(keepPracticeRecipe(browser, 'r1', { ...FIELDS, title: 'Other' }), first);
  keepPracticeRecipe(browser, 'r2', FIELDS);
  assert.deepEqual(readPracticeRecipes(browser).map(({ id }) => id), ['r1', 'r2']);
});

test('storage that is full or denied fails the save out loud', () => {
  const full = { ...storage(), setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.throws(() => keepPracticeRecipe(full, 'r1', FIELDS), /Quota/);
});

test('data it cannot read is never written over', () => {
  for (const stored of ['{not json', 'null', JSON.stringify({ version: 2, recipes: [] }), JSON.stringify({ version: 1, recipes: [{ id: 'a' }] })]) {
    const browser = storage(stored);
    assert.throws(() => keepPracticeRecipe(browser, 'r1', FIELDS));
    assert.equal(browser.getItem(PRACTICE_KEY), stored);
  }
});
