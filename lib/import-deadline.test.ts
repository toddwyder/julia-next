import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { IMPORT_MS, importDeadline } from './import-deadline.ts';

test('every part of an import gets only what is left of it, so the answer goes out first', () => {
  let now = 1000;
  const deadline = importDeadline(now, () => now);
  assert.equal(deadline.within(5000), 5000);
  now += 4800; // the household check
  assert.equal(deadline.within(16_000), 16_000);
  now += 17_000;
  assert.equal(deadline.within(16_000), IMPORT_MS - 21_800);
  now += IMPORT_MS;
  assert.equal(deadline.within(16_000), 1, 'nothing left still has to be a limit that fires');
});

test('the function is given far longer than an import may take', () => {
  const seconds = Number(/export const maxDuration = (\d+);/.exec(readFileSync(new URL('../app/api/recipe-import/route.ts', import.meta.url), 'utf8'))?.[1]);
  assert.ok(seconds * 1000 - IMPORT_MS >= 15_000, `maxDuration ${seconds}s leaves too little for the answer and the log`);
});
