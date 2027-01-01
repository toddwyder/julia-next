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
  const looked = { _time: 't2', kind: 'looked', op: 'add', made: 1, at: 6120, rtt: 60 };
  assert.match(formatTimings([{ ...heard, at: 20_000, since: 5000 }, looked, sent]), /second look had it 5\.0 s ±80 ms after the server \| NOT COUNTED: made before the other list was looking/);
});

test('the second look’s time carries the same doubt as the listener’s, and its phone’s mark is shown', () => {
  const looked = { _time: 't2', kind: 'looked', op: 'add', made: 1, at: 6120, rtt: 60 };
  assert.match(formatTimings([looked, sent]), /second look had it 5\.0 s ±80 ms after the server/);
  assert.match(formatTimings([{ ...looked, at: 900 }, sent]), /second look had it under 80 ms after the server/);
  assert.match(formatTimings([{ ...looked, at: 500, rtt: undefined, mark: 'no-clock' }, sent]),
    /second look had it unknown \(a clock was not read\) after the server \| NOT COUNTED: second look’s phone no-clock/);
});

test('an item ticked, un-ticked and ticked again pairs each arrival with its own tap', () => {
  const tick = (_time: string, tap: number, took: number) => ({ ...sent, _time, op: 'tick', tap, took });
  const arrival = (_time: string, at: number) => ({ ...heard, _time, op: 'tick', at });
  const lines = formatTimings([arrival('h2', 60_500), tick('s2', 60_000, 200), arrival('h1', 1500), tick('s1', 1000, 120)]);
  assert.deepEqual(lines.split('\n').map(line => line.split(' | ').slice(0, 2).join(' | ')), [
    's2 tick: tap→server 200 ms | server→listener 300 ms ±80 ms',
    's1 tick: tap→server 120 ms | server→listener 380 ms ±80 ms',
  ]);
  // The tick nobody heard keeps its own line, and an arrival before it is not taken for its.
  const unheard = formatTimings([tick('s2', 60_000, 200), arrival('h1', 1500)]);
  assert.match(unheard, /h1 tick: no word from the changing phone/);
  assert.match(unheard, /s2 tick: tap→server 200 ms \| no word from the other phone/);
});
