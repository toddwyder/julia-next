import assert from 'node:assert/strict';
import { test } from 'node:test';

import { discardUnsent, forgetChanges, leftovers, noteChange, refusedChanges, type Op } from './unsent.ts';

function store() {
  const held = new Map<string, string>();
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => { held.set(key, value); },
    removeItem: (key: string) => { held.delete(key); },
  };
}

test('a change stays on the device until its write settles, and only an earlier page is asked about', () => {
  const kept = store();
  const settled = noteChange(kept, 'todd', 'milk', 'add', 'before');
  noteChange(kept, 'todd', 'eggs', 'add', 'before');
  noteChange(kept, 'katina', 'rice', 'add', 'before');
  noteChange(kept, 'todd', 'jam', 'add', 'now');
  settled();
  assert.deepEqual(leftovers(kept, 'todd', 'now').map(change => change.id), ['eggs']);
  forgetChanges(kept, leftovers(kept, 'todd', 'now'));
  assert.deepEqual(leftovers(kept, 'todd', 'now'), []);
  assert.equal(discardUnsent(kept), 2);
  assert.equal(discardUnsent(kept), 0);
});

test('a change the household does not show was refused', () => {
  const refused = (ops: Op[], item: { done: boolean } | null) =>
    refusedChanges(ops.map(op => ({ id: 'milk', op })), () => item);
  assert.deepEqual(refused(['add'], null), ['add']);
  // The other phone ticked it: it did arrive.
  assert.deepEqual(refused(['add'], { done: true }), []);
  assert.deepEqual(refused(['add', 'tick'], null), ['add']);
  assert.deepEqual(refused(['tick'], { done: false }), ['tick']);
  assert.deepEqual(refused(['tick'], { done: true }), []);
  // Cleared by the other phone: a tick lost nothing.
  assert.deepEqual(refused(['tick'], null), []);
  assert.deepEqual(refused(['tick', 'undo'], { done: true }), ['undo']);
  assert.deepEqual(refused(['tick', 'undo'], null), ['undo']);
  assert.deepEqual(refused(['clear'], { done: true }), ['clear']);
  assert.deepEqual(refused(['clear'], { done: false }), []);
  assert.deepEqual(refused(['clear'], null), []);
});
