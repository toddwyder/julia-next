import assert from 'node:assert/strict';
import test from 'node:test';

import { parseTotalTime } from './total-time.ts';

test('a total time is typed in minutes, or in hours and minutes', () => {
  for (const [typed, minutes] of [['45', 45], [' 45 min ', 45], ['90 minutes', 90], ['1 h', 60], ['1 h 30', 90], ['1h30', 90], ['1 hr 30 min', 90], ['2 hours', 120], ['1 hour 5 minutes', 65], ['1:30', 90], ['0:45', 45]] as const) {
    assert.equal(parseTotalTime(typed), minutes, typed);
  }
});

test('an empty box is no time, and anything else is refused', () => {
  assert.equal(parseTotalTime('  '), null);
  for (const typed of ['0', '0 h', '1.5', '1.5 h', '1:5', '1:75', '0:00', '-5', 'an hour', '1 h 90', '30 min 1 h', '999999']) assert.equal(parseTotalTime(typed), undefined, typed);
});
