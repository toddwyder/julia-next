import assert from 'node:assert/strict';
import test from 'node:test';

import { failedTests, parseArguments, tally } from './repeat-e2e.ts';

// The two forms the line reporter has printed: on a terminal here, and in CI's log.
const output = [
  '     \x1b[31mFailed\x1b[0m  × |web| tests/household/shopping.e2e.ts:184 > after one visit the list opens',
  '      Failed  ×  web  tests/decisions/units.e2e.ts:3 > I can switch',
  '  × console error: Error: not a test',
  '[1/2] |web| tests/home.e2e.ts > the home page (passed)',
].join('\n');

test('failed tests are read from a run, without their line numbers', () => {
  assert.deepEqual(failedTests(output), ['tests/household/shopping.e2e.ts > after one visit the list opens', 'tests/decisions/units.e2e.ts > I can switch']);
});

test('a test counts once a run, and the most frequent comes first', () => {
  assert.deepEqual(tally([['b', 'b'], ['a', 'b'], []]), [['b', 2], ['a', 1]]);
});

test('the suites and 5 runs unless told otherwise', () => {
  assert.deepEqual(parseArguments([]), { runs: 5, files: ['tests/household', 'tests/decisions'] });
  assert.deepEqual(parseArguments(['--runs', '20', 'tests/home.e2e.ts']), { runs: 20, files: ['tests/home.e2e.ts'] });
  assert.equal(parseArguments(['--runs', 'many']), null);
  assert.equal(parseArguments(['--grep', 'x']), null);
});
