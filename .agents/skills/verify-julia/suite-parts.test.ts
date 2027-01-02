import assert from 'node:assert/strict';
import test from 'node:test';

import { diedAtStart, divide, partProblem, passedBeside, wholeSuite, type Report } from './suite-parts.ts';

const report = (executed: number, failed = 0): Report => ({ run: {
  status: failed ? 'failed' : 'passed',
  summary: { selected: executed, executed, passed: executed - failed, failed, interrupted: 0 },
  results: failed ? [{ file: 'tests/a.e2e.ts', titlePath: ['it breaks'], status: 'failed' }] : [],
} });

test('a run that asks for nothing but a reporter is a whole suite, of one library', () => {
  assert.equal(wholeSuite([], {}), 'household');
  assert.equal(wholeSuite(['--reporter=line'], {}), 'household');
  assert.equal(wholeSuite(['--reporter', 'line'], {}), 'household');
  assert.equal(wholeSuite(['--reporter=line'], { JULIA_VERIFY_DEMO: '1' }), 'demo');
  assert.equal(wholeSuite(['tests/home.e2e.ts', '--reporter=line'], {}), null);
  assert.equal(wholeSuite(['tests/home.e2e.ts'], { JULIA_VERIFY_DEMO: '1' }), null);
  assert.equal(wholeSuite(['--repeat-each', '3'], {}), null);
  assert.equal(wholeSuite([], { JULIA_VERIFY_URL: 'http://127.0.0.1:1/' }), null);
});

test('a part that crashes, runs nothing, writes no report or fails a test fails, by name', () => {
  assert.equal(partProblem(0, report(3)), null);
  assert.match(partProblem(1, null)!, /never wrote a report/);
  assert.match(partProblem(0, report(0))!, /ran no test/);
  assert.match(partProblem(1, report(3))!, /exit 1/);
  assert.match(partProblem(1, report(3, 1))!, /1 failed[\s\S]*tests\/a\.e2e\.ts > it breaks/);
});

test('every listed file goes to exactly one part, the long ones apart, a new file too', () => {
  const listed = ['tests/household/shopping.e2e.ts', 'tests/household/import.e2e.ts', 'tests/household/import.e2e.ts', 'tests/new.e2e.ts', 'tests/household/voice-control.e2e.ts'].map(file => ({ file }));
  const parts = divide(listed, 2);
  assert.deepEqual(parts[0], { files: ['tests/household/shopping.e2e.ts'], tests: 1 });
  assert.deepEqual(parts.flatMap(part => part.files).sort(), [...new Set(listed.map(one => one.file))].sort());
  assert.equal(parts.reduce((sum, part) => sum + part.tests, 0), listed.length);
  assert.equal(divide(listed.slice(0, 1), 3).length, 1);
});

test('a part that ran nothing died at the start; one with a failed test did not', () => {
  assert.equal(diedAtStart(null), true);
  assert.equal(diedAtStart(report(0)), true);
  assert.equal(diedAtStart(report(3, 1)), false);
});

test('the demonstration run takes the word of the part beside only for this run, attempt and commit, complete and passed', () => {
  const env = { GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: 'abc' };
  const beside = { run: '7', attempt: '2', commit: 'abc', tests: 33 };
  assert.equal(passedBeside(beside, report(33), env), 33);
  // On this server, or with nothing left by a part, it runs.
  assert.equal(passedBeside(beside, report(33), {}), null);
  assert.equal(passedBeside(null, report(33), env), null);
  assert.equal(passedBeside(beside, null, env), null);
  // Another run, a rerun of this one, another commit.
  assert.equal(passedBeside({ ...beside, run: '6' }, report(33), env), null);
  assert.equal(passedBeside({ ...beside, attempt: '1' }, report(33), env), null);
  assert.equal(passedBeside({ ...beside, commit: 'def' }, report(33), env), null);
  // Fewer tests than listed, a failed one, a run that did not pass, nothing listed.
  assert.equal(passedBeside(beside, report(32), env), null);
  assert.equal(passedBeside(beside, report(33, 1), env), null);
  const errored = report(33);
  errored.run.status = 'failed';
  assert.equal(passedBeside(beside, errored, env), null);
  assert.equal(passedBeside({ ...beside, tests: 0 }, report(0), env), null);
});
