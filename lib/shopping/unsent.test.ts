import assert from 'node:assert/strict';
import { test } from 'node:test';

import { discardUnsent, forgetChanges, latestChanges, leftovers, noteChange, refusedChanges, resendEdits, tickRefused, tracked, writeLost, type Edit, type Op } from './unsent.ts';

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

test('a menu change the item does not show is sent again only where nobody has changed the item since, the newest for each', async () => {
  const note = (name: string, edits: number) => ({ id: 'milk', edit: { fields: { name }, edits } satisfies Edit });
  const run = async (changes: { id: string; edit?: Edit }[], held: { name: string; edits?: number } | undefined, refuse = false) => {
    const sent: string[] = [];
    const lost = await resendEdits(changes, () => held, async (_, fields) => {
      sent.push(fields.name!);
      if (refuse) throw new Error('refused');
    });
    return [lost, sent];
  };
  assert.deepEqual(await run([note('Oat milk', 0)], { name: 'Milk' }), [0, ['Oat milk']]);
  assert.deepEqual(await run([note('Oat milk', 0)], { name: 'Milk' }, true), [1, ['Oat milk']]);
  assert.deepEqual(await run([note('Oat milk', 0)], { name: 'Oat milk', edits: 1 }), [0, []]);
  assert.deepEqual(await run([note('Oat milk', 0)], { name: 'Soy milk', edits: 1 }), [1, []]);
  assert.deepEqual(await run([note('Oat milk', 0)], undefined), [0, []]);
  assert.deepEqual(await run([note('Oat milk', 0), note('Rye milk', 1)], { name: 'Oat milk', edits: 1 }), [0, ['Rye milk']]);
  // A removal's tick and delete are judged as ticks and clears, beside it and not mixed into it.
  assert.deepEqual(await run([{ id: 'milk' }, note('Oat milk', 0)], { name: 'Milk' }), [0, ['Oat milk']]);
  assert.deepEqual(refusedChanges([{ id: 'milk', op: 'edit' }, { id: 'milk', op: 'tick' }], () => ({ done: true })), []);
});

test('a menu change the browser will not note is reported before it is written', async () => {
  const refused: unknown[] = [];
  const full = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
  await tracked(full, 'todd', 'milk', 'edit', async () => {}, thrown => refused.push(thrown), undefined, { fields: { name: 'Oat milk' }, edits: 0 });
  assert.deepEqual(refused, [{ code: 'not-kept' }]);
});
