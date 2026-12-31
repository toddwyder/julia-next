import assert from 'node:assert/strict';
import test from 'node:test';

import { isStapleRecord, oldestStapleFirst } from './source.ts';

const salt = { id: 'b', name: 'Salt', createdAt: '2026-12-28T00:00:01.000Z' };

test('only a whole pantry staple is believed', () => {
  assert.equal(isStapleRecord(salt), true);
  for (const wrong of [null, 'salt', { ...salt, id: '' }, { ...salt, id: 1 }, { ...salt, name: ' ' }, { ...salt, name: 1 }, { ...salt, createdAt: 1 }]) {
    assert.equal(isStapleRecord(wrong), false, JSON.stringify(wrong));
  }
});

test('the pantry is shown oldest first, the same way on every phone', () => {
  const older = { ...salt, id: 'z', createdAt: '2026-12-27T00:00:00.000Z' };
  const twin = { ...salt, id: 'a' };
  const kept = [salt, older, twin];
  assert.deepEqual(oldestStapleFirst(kept).map(staple => staple.id), ['z', 'a', 'b']);
  assert.deepEqual(kept.map(staple => staple.id), ['b', 'z', 'a']);
});
