import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrivals, slowSeconds } from './slow.ts';

const item = (id: string, at: number) => ({ id, createdAt: new Date(at).toISOString() });

test('a change is slow past 10 seconds, and past 5 minutes was waiting for a signal', () => {
  assert.equal(slowSeconds(10_000), null);
  assert.equal(slowSeconds(27_400), 27);
  assert.equal(slowSeconds(5 * 60_000), null);
});

test('an item added while this phone was looking and heard late is told once', () => {
  let now = 1_000_000;
  const watch = arrivals(() => now);
  const added = now + 1000;
  now += 29_000;
  assert.deepEqual(watch.hear([item('milk', added)]), [28]);
  assert.deepEqual(watch.hear([item('milk', added)]), []);
});

test('what was on the list before, or added while the phone was away, says nothing', () => {
  let now = 1_000_000;
  const watch = arrivals(() => now);
  assert.deepEqual(watch.hear([item('old', now - 30_000)]), []);
  const whileAway = now + 1000;
  now += 40_000;
  watch.restart();
  assert.deepEqual(watch.hear([item('eggs', whileAway)]), []);
  assert.deepEqual(watch.hear([item('rice', now)]), []);
});
