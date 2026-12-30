// Every way an `--apply` can fail is reported. Nothing here cleans anything.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { applyAndRecord, type Steps } from './clean-server-apply.ts';
import { testFolder } from './test-folder.ts';

function steps(t: TestContext, change: Partial<Steps<number>>) {
  const folder = testFolder(t, 'cs-test-');
  const reported: string[] = [];
  const cleaned: string[] = [];
  const made: Steps<number> = {
    state: join(folder, 'state'),
    space: () => 0,
    printSpace: () => {},
    clean: () => { cleaned.push('cleaned'); return { exit: 0, removed: [], refused: [], needsHuman: [], failed: [], unreadable: [] }; },
    report: async code => { reported.push(code); },
    ...change,
  };
  return { folder, reported, cleaned, made };
}

const fail = (why: string) => () => { throw new Error(why); };

test('a clean that goes well reports nothing', async t => {
  const { made, reported } = steps(t, {});
  assert.equal(await applyAndRecord('apply', made), 0);
  assert.deepEqual(reported, []);
});

for (const [what, change] of [
  ['the measurement before the clean fails', { space: fail('git worktree list failed') }],
  ['the measurement after the clean fails', { printSpace: fail('git worktree list failed') }],
] as const) {
  test(`when ${what}, it is reported`, async t => {
    const { made, reported } = steps(t, change);
    await assert.rejects(applyAndRecord('apply', made), /git worktree list failed/);
    assert.deepEqual(reported, ['threw']);
  });
}

test('when the first state write fails, it is reported and nothing is cleaned', async t => {
  const { folder, made, reported, cleaned } = steps(t, {});
  const file = join(folder, 'a-file');
  writeFileSync(file, '');
  await assert.rejects(applyAndRecord('apply', { ...made, state: file }), /ENOTDIR|EEXIST/);
  assert.deepEqual(reported, ['threw']);
  assert.deepEqual(cleaned, []);
});
