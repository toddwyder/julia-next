import assert from 'node:assert/strict';
import { test } from 'node:test';

import { discardUnsent, forgetChanges, latestChanges, leftovers, noteChange, refusedChanges, tickRefused, tracked, writeLost, type Op } from './unsent.ts';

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

test('an added item this device never stored is written again, and no other', async () => {
  const kept = store();
  const item = (id: string) => ({ id, name: id, aisle: 'misc' as const, done: false, createdAt: '2026-12-30T00:00:00.000Z' });
  for (const id of ['stored', 'lost']) noteChange(kept, 'todd', id, 'add', 'before', item(id));
  noteChange(kept, 'todd', 'ticked', 'tick', 'before');
  const written: string[] = [];
  await writeLost(leftovers(kept, 'todd', 'now'), async id => {
    if (id !== 'stored') throw new Error('not on this device');
  }, lost => written.push(lost.id));
  assert.deepEqual(written, ['lost']);
});

test('the notes a phone already holds are still read, and unreadable ones are dropped', () => {
  const kept = store();
  // The key is what a phone holds over an update: a new one would forget what was never sent.
  noteChange(kept, 'todd', 'milk', 'add', 'before');
  assert.ok(kept.getItem('julia.unsent-shopping.v1'));
  for (const unreadable of ['{}', 'not json']) {
    kept.setItem('julia.unsent-shopping.v1', unreadable);
    assert.deepEqual(leftovers(kept, 'todd'), []);
  }
});

test('an add the browser will not note is reported at once, while its write is still to come, and is written all the same', async () => {
  const full = { ...store(), setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  const told: unknown[] = [];
  let writes = 0;
  // Never settles, as with no signal, or a cook who has left the page.
  const write = () => { writes += 1; return new Promise<void>(() => {}); };
  void tracked(full, 'todd', 'milk', 'add', write, thrown => told.push(thrown));
  assert.deepEqual([...told], [{ code: 'not-kept' }]);
  assert.equal(writes, 1);
  // Only an add can be lost this way, and only a refused note says so.
  // In a later turn, so that the one report a tap allows cannot hide a second one.
  await Promise.resolve();
  void tracked(full, 'todd', 'milk', 'tick', write, thrown => told.push(thrown));
  void tracked(store(), 'todd', 'eggs', 'add', write, thrown => told.push(thrown));
  assert.equal(told.length, 1);
  assert.equal(writes, 3);
});

test('a whole recipe added in one tap makes one such report, and a later tap makes another', async () => {
  const full = { ...store(), setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  let told = 0;
  const add = (id: string) => void tracked(full, 'todd', id, 'add', async () => {}, () => { told += 1; });
  await Promise.resolve();
  for (const id of ['milk', 'butter', 'eggs']) add(id);
  assert.equal(told, 1);
  await Promise.resolve();
  add('oregano');
  assert.equal(told, 2);
});

test('a change by hand is judged by its count of edits, whatever the tick says, and a removal like a clear', () => {
  const refused = (changes: { op: Op; edits?: number }[], held: { done: boolean; edits?: number } | null) =>
    refusedChanges(changes.map(change => ({ id: 'milk', ...change })), () => held);
  assert.deepEqual(refused([{ op: 'edit', edits: 1 }], { done: false }), ['edit']);
  assert.deepEqual(refused([{ op: 'edit', edits: 1 }], { done: false, edits: 1 }), []);
  // Removed by the other phone: nothing was lost.
  assert.deepEqual(refused([{ op: 'edit', edits: 1 }], null), []);
  assert.deepEqual(refused([{ op: 'edit', edits: 1 }, { op: 'tick' }], { done: true }), ['edit']);
  assert.deepEqual(refused([{ op: 'tick' }, { op: 'edit', edits: 1 }], { done: false, edits: 1 }), ['tick']);
  assert.deepEqual(refused([{ op: 'remove' }], { done: true }), ['remove']);
  assert.deepEqual(refused([{ op: 'remove' }], null), []);
  assert.deepEqual(refused([{ op: 'remove' }, { op: 'undo' }], { done: false }), []);
});
