import assert from 'node:assert/strict';
import test from 'node:test';

import { emulatorEnv } from '../../../lib/firebase-emulators.ts';
import { buildRefusal, diedAtStart, divide, partProblem, wholeSuite, type Report } from './suite-parts.ts';

const report = (executed: number, failed = 0, skipped = 0): Report => ({ run: {
  summary: { selected: executed, executed, passed: executed - failed - skipped, failed, interrupted: 0 },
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
  assert.match(partProblem(0, report(0))!, /passed no test/);
  // A skipped test counts as executed. The release test skips in a part whose others pass.
  assert.match(partProblem(0, report(3, 0, 3))!, /passed no test/);
  assert.equal(diedAtStart(report(3, 0, 3)), true);
  assert.equal(partProblem(0, report(48, 0, 1)), null);
  assert.match(partProblem(1, report(3))!, /exit 1/);
  assert.match(partProblem(1, report(3, 1))!, /1 failed[\s\S]*tests\/a\.e2e\.ts > it breaks/);
});

test('every listed file goes to exactly one part, the long ones apart, a new file too', () => {
  const listed = ['tests/household/shopping.e2e.ts', 'tests/household/import.e2e.ts', 'tests/household/import.e2e.ts', 'tests/new.e2e.ts', 'tests/household/voice-control.e2e.ts'].map(file => ({ file }));
  const parts = divide(listed, 2);
  assert.deepEqual(parts[0], { files: ['tests/household/shopping.e2e.ts'], tests: 1 });
  assert.deepEqual(parts.flatMap(part => part.files).sort(), [...new Set(listed.map(one => one.file))].sort());
  assert.equal(parts.reduce((sum, part) => sum + part.tests, 0), listed.length);
});

test('a part in which nothing passed died at the start; one with a failed test among passes did not', () => {
  assert.equal(diedAtStart(null), true);
  assert.equal(diedAtStart(report(0)), true);
  assert.equal(diedAtStart(report(3, 1)), false);
});

test('a part is not built unless every setting names this run’s emulators', () => {
  const settings = emulatorEnv({ run: 'x', projectId: 'demo-julia-x', ports: { auth: 1, firestore: 2, websocket: 3, hub: 4, logging: 5 } });
  assert.equal(buildRefusal(settings), null);
  for (const name of ['NEXT_PUBLIC_FIREBASE_EMULATOR', 'NEXT_PUBLIC_EMULATOR_PROJECT_ID', 'NEXT_PUBLIC_AUTH_EMULATOR_HOST', 'NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST']) {
    assert.match(buildRefusal({ ...settings, [name]: undefined })!, new RegExp(`${name} must`));
  }
  assert.match(buildRefusal({ ...settings, NEXT_PUBLIC_EMULATOR_PROJECT_ID: 'julia-household' })!, /PROJECT_ID must/);
  assert.match(buildRefusal({ ...settings, NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' })!, /FIRESTORE_EMULATOR_HOST must/);
});
