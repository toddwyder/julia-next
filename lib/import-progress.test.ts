import assert from 'node:assert/strict';
import test from 'node:test';

import { loadProgress, saveProgress } from './import-progress.ts';

function tab(): Map<string, string> {
  const stored = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  Object.assign(globalThis, { window: { sessionStorage } });
  return stored;
}

const review = { id: 'r1', draft: { title: 'Shortbread', leftOut: [] } };

test('a half-done import comes back to the same library only', () => {
  tab();
  saveProgress('household', { input: 'flour', failedLink: '', review });
  assert.deepEqual(loadProgress('household'), { input: 'flour', failedLink: '', review });
  assert.equal(loadProgress('someone-else'), null);
});

test('an import with nothing left in it is forgotten', () => {
  const stored = tab();
  saveProgress('household', { input: 'flour', failedLink: '', review: null });
  saveProgress('household', { input: '', failedLink: '', review: null });
  assert.equal(stored.size, 0);
});

test('a stored review with no left-out list is not shown again', () => {
  const stored = tab();
  saveProgress('household', { input: 'flour', failedLink: '', review });
  const [[key, value]] = stored;
  stored.set(key, value.replace('"leftOut":[]', '"leftOut":null'));
  assert.deepEqual(loadProgress('household'), { input: 'flour', failedLink: '', review: null });
});
