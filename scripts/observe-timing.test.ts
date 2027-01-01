import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatTimings } from './observe-timing.ts';

const sent = { _time: 't1', kind: 'sent', op: 'add', made: 1, tap: 1000, took: 120, rtt: 100, link: 'auto' };
const heard = { _time: 't2', kind: 'heard', op: 'add', made: 1, at: 1500, screen: 16, since: 500, age: 1000, way: 'open', rtt: 60, link: 'auto' };

test('one line shows every part, with how unsure the part between the phones is', () => {
  assert.equal(formatTimings([heard, sent]), 't1 add: tap→server 120 ms | server→listener 380 ms ±80 ms | listener→screen 16 ms | listening 1.0 s (open) | link auto');
});

test('a part between the phones smaller than the doubt is said as under it, never below nothing', () => {
  for (const at of [1150, 900]) assert.match(formatTimings([{ ...heard, at }, sent]), /server→listener under 80 ms/);
});

test('a half that never came is said, and a second look and a change made before the list looked are marked', () => {
  assert.match(formatTimings([sent]), /tap→server 120 ms \| no word from the other phone/);
  assert.match(formatTimings([heard]), /no word from the changing phone \| listener→screen 16 ms/);
  const looked = { _time: 't2', kind: 'looked', op: 'add', made: 1, at: 6120 };
  assert.match(formatTimings([{ ...heard, at: 20_000, since: 5000 }, looked, sent]), /second look had it 5\.0 s after the server \| NOT COUNTED: made before the other list was looking/);
});
