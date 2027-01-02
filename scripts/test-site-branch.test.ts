import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEST_SITE_BRANCH } from '../lib/site.ts';
import { publish, push } from './publish-test-site.ts';
import { branchSettings, otherNames } from './setup-test-branch.ts';

test('every setting is written for the test site branch of previews, and for nothing else', () => {
  const written = branchSettings([{ key: 'A', value: '1' }, { key: 'B', value: '2', secret: true }]);
  assert.deepEqual(written.map(({ target, gitBranch, type }) => [target.join(), gitBranch, type]), [
    ['preview', TEST_SITE_BRANCH, 'plain'], ['preview', TEST_SITE_BRANCH, 'sensitive'],
  ]);
});

test('the check that the real Julia is untouched counts every setting that is not on the branch', () => {
  assert.deepEqual(otherNames([
    { key: 'B', target: ['production'] },
    { key: 'A', target: ['preview'], gitBranch: 'preview/other' },
    { key: 'C', target: ['preview'], gitBranch: TEST_SITE_BRANCH },
  ]), ['A [preview] preview/other', 'B [production]']);
});

test('publishing pushes a new commit of the named files to the test site branch and no other', () => {
  const calls: string[][] = [];
  push('some-ref', (...args) => {
    calls.push(args);
    return args[0] === 'rev-parse' ? 'source0123' : args[0] === 'commit-tree' ? 'made456' : '';
  });
  assert.deepEqual(calls[1].slice(0, 4), ['commit-tree', 'source0123^{tree}', '-p', 'source0123']);
  assert.deepEqual(calls[2], ['push', '--quiet', '--force', 'origin', `made456:refs/heads/${TEST_SITE_BRANCH}`]);
});

test('a publish the stop refuses pushes nothing, and answers with its reason', async () => {
  const calls: string[][] = [];
  const said = await publish('HEAD', { git: (...args) => { calls.push(args); return ''; }, stop: async () => 'Refused: 70 are used.' });
  assert.equal(said, 'Refused: 70 are used.');
  assert.deepEqual(calls, []);
});

test('a push the hook on this server refuses is answered with its reason, not reported as another failure', async () => {
  const stderr = 'Refused: a push to refs/heads/preview/test-site, because 70 are used.\nPreviews and the test site stop at 70.\nerror: failed to push some refs\n';
  const git = (...args: string[]) => {
    if (args[0] === 'push') throw Object.assign(Error('Command failed'), { stderr });
    return 'abc';
  };
  assert.equal(await publish('HEAD', { git, stop: async () => null }),
    'Refused: a push to refs/heads/preview/test-site, because 70 are used.\nPreviews and the test site stop at 70.');
});

test('any other failure to push is still a failure', async () => {
  const git = (...args: string[]) => {
    if (args[0] === 'push') throw Object.assign(Error('Command failed'), { stderr: 'fatal: no network\n' });
    return 'abc';
  };
  await assert.rejects(publish('HEAD', { git, stop: async () => null }), /Command failed/);
});
