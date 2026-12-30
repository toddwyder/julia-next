import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEST_SITE_BRANCH } from '../lib/site.ts';
import { push } from './publish-test-site.ts';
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
