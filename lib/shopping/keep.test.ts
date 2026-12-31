import assert from 'node:assert/strict';
import test from 'node:test';

import { isKeepStatus, itemFor, keepWarning, STALE_AFTER } from './keep.ts';

test('a said item goes on the list, in its aisle', () => {
  const item = itemFor('keep-1', ' Oregano ', [], '2026-01-01T00:00:00.000Z');
  assert.equal(item?.name, 'Oregano');
  assert.equal(item?.done, false);
  assert.equal(item?.id, 'keep-1');
});

test('what is already waiting on the list is not added again', () => {
  assert.equal(itemFor('keep-2', 'oregano', [{ name: 'Oregano', done: false }]), null);
  assert.equal(itemFor('keep-2', 'lemons', [{ name: 'lemon', done: false }]), null);
  assert.equal(itemFor('keep-2', '   ', []), null);
});

test('a ticked item or a recipe line does not stop a new one', () => {
  assert.ok(itemFor('keep-3', 'oregano', [{ name: 'oregano', done: true }]));
  assert.ok(itemFor('keep-3', 'oregano', [{ name: 'oregano', done: false, recipeId: 'r' }]));
});

test('the screen warns when Google turns Julia away, or nothing has been checked for hours', () => {
  const now = Date.parse('2026-01-02T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const status = { startedAt: ago(STALE_AFTER * 10), needsPerson: false };
  assert.equal(keepWarning(null, now), null);
  assert.equal(keepWarning({ ...status, lastSyncAt: ago(60_000) }, now), null);
  assert.equal(keepWarning({ ...status, lastSyncAt: ago(STALE_AFTER + 1) }, now), 'stale');
  assert.equal(keepWarning(status, now), 'stale');
  assert.equal(keepWarning({ startedAt: ago(1000), needsPerson: false }, now), null);
  assert.equal(keepWarning({ ...status, lastSyncAt: ago(0), needsPerson: true }, now), 'needs-person');
});

test('a sync status is only believed when every field of it reads', () => {
  const whole = { startedAt: '2026-01-02T00:00:00.000Z', needsPerson: false };
  assert.equal(isKeepStatus(whole), true);
  assert.equal(isKeepStatus({ ...whole, lastSyncAt: whole.startedAt }), true);
  for (const wrong of [null, undefined, 'ok', {}, { ...whole, startedAt: 1 }, { ...whole, needsPerson: 'no' }, { ...whole, lastSyncAt: 1 }]) {
    assert.equal(isKeepStatus(wrong), false, JSON.stringify(wrong));
  }
});

test('something else waiting on the list does not stop a new item', () => {
  assert.ok(itemFor('keep-4', 'oregano', [{ name: 'milk', done: false }]));
});
