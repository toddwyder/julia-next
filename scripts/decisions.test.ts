// The list `pnpm decisions` prints is only worth reading if it cannot leave a decision out.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { readDecisions } from '../.agents/skills/verify-julia/tests/decisions/index.ts';
import { scratchDir } from './scratch-dir.mjs';

const index = join(import.meta.dirname, '../.agents/skills/verify-julia/tests/decisions/index.ts');

function planted(t: test.TestContext, files: Record<string, string>): string {
  const folder = mkdtempSync(join(scratchDir, 'decisions-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(folder, name), body);
  return folder;
}

test('every test in the decisions folder is named with its own sentence', () => {
  const { files, problems } = readDecisions();
  assert.deepEqual(problems, []);
  assert.ok(files.length > 0);
});

test('a name that is no sentence, a built name, a skipped test and a repeat each fail the command', t => {
  const folder = planted(t, {
    'a.e2e.ts': "test('The box is empty.', run);\ntest('opens the box', run);\ntest(`The ${name} box.`, run);\n",
    'b.test.ts': "test.skip('The lid shuts.', run);\n  it(title, run);\ntest('The box is empty.', run);\n// test('not one', run)\n",
  });
  const { files, problems } = readDecisions(folder);
  assert.deepEqual(files, [{ file: 'a.e2e.ts', sentences: ['The box is empty.'] }, { file: 'b.test.ts', sentences: ['The lid shuts.', 'The box is empty.'] }]);
  assert.equal(problems.length, 5, problems.join('\n'));
  const run = spawnSync(process.execPath, [index, folder], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, 'a.e2e.ts\n  The box is empty.\nb.test.ts\n  The lid shuts.\n  The box is empty.\n');
});
