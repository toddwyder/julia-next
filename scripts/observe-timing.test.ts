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

test('a single tap pairs even when a phone did not read the clock, without comparing clocks', () => {
  const oneTap = { ...sent, _time: 's1', tap: 100_000, took: 120, rtt: 100 };
  // Listener clock behind (no-clock): still one line, server→listener unknown.
  assert.equal(
    formatTimings([{ ...heard, _time: 'h1', at: 95_300, since: 94_300, rtt: undefined, mark: 'no-clock' }, oneTap]),
    's1 add: tap→server 120 ms | server→listener unknown (a clock was not read) | listener→screen 16 ms | listening 1.0 s (open) | NOT COUNTED: other phone no-clock | link auto',
  );
  // Listener clock minutes fast (no-clock): must not falsely mark "made before the other list was looking".
  const fast = formatTimings([{ ...heard, _time: 'h1', at: 700_000, since: 699_000, rtt: undefined, mark: 'no-clock' }, oneTap]);
  assert.doesNotMatch(fast, /made before the other list was looking/);
  // Changing phone has no-clock: still one line.
  assert.match(
    formatTimings([heard, { ...oneTap, rtt: undefined, mark: 'no-clock' }]),
    /s1 add: tap→server 120 ms \| server→listener unknown \(a clock was not read\) \| .*NOT COUNTED: changing phone no-clock/,
  );
});

test('multiple taps with a missing clock on either side stay unpaired rather than guessing', () => {
  const tick = (_time: string, tap: number, took: number, extra = {}) => ({ ...sent, _time, op: 'tick', tap, took, ...extra });
  const arrival = (_time: string, at: number, extra = {}) => ({ ...heard, _time, op: 'tick', at, ...extra });
  // Listener has no-clock, two calibrated taps: ambiguous, no server→listener printed.
  const noListenerClock = formatTimings([
    arrival('h1', 95_300, { since: 94_300, rtt: undefined, mark: 'no-clock' }),
    tick('s2', 60_000, 200),
    tick('s1', 1000, 120),
  ]);
  assert.match(noListenerClock, /h1 tick: which tap is unknown \(a clock was not read\)/);
  assert.match(noListenerClock, /s2 tick: tap→server 200 ms \| which arrival is unknown \(a clock was not read\)/);
  assert.doesNotMatch(noListenerClock, /server→listener/);

  // One of the two taps has no-clock, listener has a clock: still ambiguous.
  const noSenderClock = formatTimings([
    arrival('h1', 1500),
    tick('s2', 95_000, 200, { rtt: undefined, mark: 'no-clock' }),
    tick('s1', 1000, 120),
  ]);
  assert.match(noSenderClock, /h1 tick: which tap is unknown \(a clock was not read\)/);
  assert.doesNotMatch(noSenderClock, /server→listener/);
});

test('two listeners pair independently and second look pairs only with its own tap', () => {
  const tick = (_time: string, tap: number, took: number) => ({ ...sent, _time, op: 'tick', tap, took });
  const arrival = (_time: string, at: number, extra = {}) => ({ ...heard, _time, op: 'tick', at, ...extra });
  // Two listeners on one tap where one has no-clock: calibrated listener gets its timing, the other gets unknown.
  const mixed = formatTimings([
    arrival('h2', 95_300, { since: 94_300, rtt: undefined, mark: 'no-clock' }),
    arrival('h1', 100_500, { since: 99_500 }),
    tick('s1', 100_000, 120),
  ]);
  assert.match(mixed, /server→listener unknown \(a clock was not read\)/);
  assert.match(mixed, /server→listener 380 ms ±80 ms/);

  // Second look pairs with its own tap, not an earlier unmatched arrival.
  const withLooked = formatTimings([
    { _time: 'l2', kind: 'looked', op: 'tick', made: 1, at: 65_200, rtt: 60 },
    tick('s2', 60_000, 200),
    arrival('h1', 1500),
  ]);
  const [heardLine, sentLine] = withLooked.split('\n');
  assert.doesNotMatch(heardLine, /second look/);
  assert.match(sentLine, /second look had it 5\.0 s ±80 ms after the server/);
});

test('a change the second look showed in view counts, though the listener’s late copy came after the phone was put away', () => {
  // The add of 11:52:30 on 1 January: stored 2.4 s after the tap, shown by the look 5.6 s later, brought by the listener 19.7 s after the server.
  const made = Date.parse('2027-01-01T11:52:30.397Z');
  const tap = made;
  const from = { ...sent, made, tap, took: 2400, rtt: 114 };
  const late = { ...heard, made, at: tap + 2400 + 19_700, since: made - 3300, age: 25_400, screen: undefined, mark: 'hidden', rtt: 114 };
  const looked = { _time: 't2', kind: 'looked', op: 'add', made, at: tap + 2400 + 5600, rtt: 114 };
  const line = formatTimings([late, looked, from]);
  assert.match(line, /second look had it 5\.6 s ±114 ms after the server/);
  assert.doesNotMatch(line, /NOT COUNTED/);
  assert.match(formatTimings([late, { ...looked, mark: 'hidden' }, from]), /NOT COUNTED: other phone hidden, second look’s phone hidden/);
  assert.match(formatTimings([late, from]), /NOT COUNTED: other phone hidden/);
});

test('a change made or heard in a headless browser says so on its line', () => {
  for (const halves of [[{ ...heard, browser: 'headless' }, sent], [heard, { ...sent, browser: 'headless' }]]) {
    assert.match(formatTimings(halves), / \| browser=headless/);
  }
  assert.doesNotMatch(formatTimings([heard, sent]), /browser/);
});
