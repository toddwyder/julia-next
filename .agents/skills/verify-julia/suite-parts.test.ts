import assert from 'node:assert/strict';
import test from 'node:test';

import { partProblem, wholeSuite, type Report } from './suite-parts.ts';

const report = (executed: number, failed = 0): Report => ({ run: {
  summary: { executed, failed, interrupted: 0 },
  results: failed ? [{ file: 'tests/a.e2e.ts', titlePath: ['it breaks'], status: 'failed' }] : [],
} });

test('only a run that asks for nothing but a reporter is split into parts', () => {
  assert.equal(wholeSuite([], {}), true);
  assert.equal(wholeSuite(['--reporter=line'], {}), true);
  assert.equal(wholeSuite(['--reporter', 'line'], {}), true);
  assert.equal(wholeSuite(['tests/home.e2e.ts', '--reporter=line'], {}), false);
  assert.equal(wholeSuite(['--repeat-each', '3'], {}), false);
  assert.equal(wholeSuite([], { JULIA_VERIFY_DEMO: '1' }), false);
  assert.equal(wholeSuite([], { JULIA_VERIFY_URL: 'http://127.0.0.1:1/' }), false);
});

test('a part that crashes, runs nothing, writes no report or fails a test fails, by name', () => {
  assert.equal(partProblem(0, report(3)), null);
  assert.match(partProblem(1, null)!, /never wrote a report/);
  assert.match(partProblem(0, report(0))!, /ran no test/);
  assert.match(partProblem(1, report(3))!, /exit 1/);
  assert.match(partProblem(1, report(3, 1))!, /1 failed[\s\S]*tests\/a\.e2e\.ts > it breaks/);
});
