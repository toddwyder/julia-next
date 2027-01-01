import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { removeClosedRuns } from './card-runs-clean.ts';
import { scratchDir } from './scratch-dir.mjs';

test('saving a run removes only closed cards with no open pull request, and nothing when it cannot tell', async t => {
  mkdirSync(scratchDir, { recursive: true });
  const root = mkdtempSync(join(scratchDir, 'card-runs-clean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: root, encoding: 'utf8' });
  const cards = ['JUL-1', 'JUL-2', 'JUL-3', 'JUL-4', 'JUL-5'];
  for (const card of cards) {
    mkdirSync(join(root, 'scripts/card-runs', card), { recursive: true });
    writeFileSync(join(root, 'scripts/card-runs', card, 'before.json'), '{}');
  }
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'runs');
  const left = () => readdirSync(join(root, 'scripts/card-runs')).sort();
  const said: string[] = [];
  const pulls = async () => [{ title: 'x (JUL-3)', headRefName: 'x', files: [{ path: 'scripts/card-runs/JUL-4/steps.ts' }] }];
  await removeClosedRuns(root, 'JUL-5', line => said.push(line), { pulls, state: async () => { throw new Error('Linear answered 500'); } });
  assert.deepEqual(left(), cards);
  assert.deepEqual(said.splice(0), ['Closed cards’ saved runs were left: Linear answered 500']);
  await removeClosedRuns(root, 'JUL-5', line => said.push(line), { pulls, state: async card => card === 'JUL-2' ? 'started' : 'completed' });
  assert.deepEqual(left(), ['JUL-2', 'JUL-3', 'JUL-4', 'JUL-5']);
  assert.equal(git('status', '--porcelain').trim(), 'D  scripts/card-runs/JUL-1/before.json');
});
