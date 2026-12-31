import assert from 'node:assert/strict';
import test from 'node:test';

import { listMark, MARKS } from './fresh-list.ts';

test("the list's marks come only from a fixed set, which bounds the records a device can keep", () => {
  assert.equal(listMark(0), 'julia-list-0');
  assert.equal(listMark(1 - Number.EPSILON), `julia-list-${MARKS - 1}`);
  const seen = new Set(Array.from({ length: MARKS * 20 }, () => listMark()));
  assert.ok(seen.size <= MARKS);
  for (const mark of seen) assert.match(mark, /^julia-list-(0|[1-9]\d{0,2})$/);
});
