import assert from 'node:assert/strict';
import { test } from 'node:test';

import { discardUnsent, forgetChanges, latestChanges, leftovers, noteChange, refusedChanges, tickRefused, tracked, type Op } from './unsent.ts';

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

test('a write that fails at once is told like one that is refused later', async () => {
  const kept = store();
  const refusal = new Error('the database stopped working');
  for (const write of [() => { throw refusal; }, () => Promise.reject(refusal)]) {
    const told: unknown[] = [];
    await assert.rejects(async () => tracked(kept, 'todd', 'milk', 'add', write, thrown => told.push(thrown)), refusal);
    assert.deepEqual(told, [refusal]);
    assert.deepEqual(leftovers(kept, 'todd', 'later'), []);
  }
});

test('a refused tick is a failure only while it is the last word on an item that is still there', async () => {
  const refusal = new Error('refused');
  const changing = latestChanges();
  const ticked = changing('milk');
  await assert.rejects(tickRefused(refusal, ticked, async () => true), refusal);
  await assert.rejects(tickRefused(refusal, ticked, () => Promise.reject(new Error('no answer'))), refusal);
  await tickRefused(refusal, ticked, async () => false);
  // Undone while the household was being asked: the item is there because of the Undo.
  await tickRefused(refusal, ticked, async () => { changing('milk'); return true; });
  await tickRefused(refusal, ticked, async () => true);
});
