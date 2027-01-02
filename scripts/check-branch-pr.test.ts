import assert from 'node:assert/strict';
import test from 'node:test';

import { branchesWithoutOpenPullRequests, previewWarnings } from './check-branch-pr.ts';

const repository = 'toddwyder/julia-next';

test('non-main branches without an open pull request fail', () => {
  const branches = [{ name: 'main' }, { name: 'build/jul-253' }, { name: 'orphan' }];
  const pulls = [{ state: 'open', base: { ref: 'main' }, head: { ref: 'build/jul-253', repo: { full_name: repository } } }];
  assert.deepEqual(branchesWithoutOpenPullRequests({ branches, pulls, repository }), ['orphan']);
});

test('closed, cross-repository and non-main pull requests do not satisfy the policy', () => {
  const branches = [{ name: 'closed' }, { name: 'fork' }, { name: 'wrong-base' }];
  const pulls = [
    { state: 'closed', base: { ref: 'main' }, head: { ref: 'closed', repo: { full_name: repository } } },
    { state: 'open', base: { ref: 'main' }, head: { ref: 'fork', repo: { full_name: 'elsewhere/fork' } } },
    { state: 'open', base: { ref: 'release' }, head: { ref: 'wrong-base', repo: { full_name: repository } } },
  ];
  assert.deepEqual(branchesWithoutOpenPullRequests({ branches, pulls, repository }), ['closed', 'fork', 'wrong-base']);
});

test('archive branches are kept on purpose and need no pull request, but look-alikes do', () => {
  const branches = [{ name: 'archive/proto-brief-quote-check-20261213T174627Z' }, { name: 'archived-work' }, { name: 'archive' }];
  assert.deepEqual(branchesWithoutOpenPullRequests({ branches, pulls: [], repository }), ['archive', 'archived-work']);
});

test('preview branches need no pull request, so one builder\'s preview never fails another\'s pull request', () => {
  const branches = [{ name: 'preview/x' }, { name: 'previews/y' }, { name: 'preview' }, { name: 'orphan' }];
  assert.deepEqual(branchesWithoutOpenPullRequests({ branches, pulls: [], repository }), ['orphan', 'preview', 'previews/y']);
});

test('a preview branch is warned about once its last commit is over 24 hours old', async () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const dates: Record<string, string> = { a: '2026-12-28T11:00:00Z', b: '2026-12-28T13:00:00Z', c: '2026-12-01T00:00:00Z' };
  const branches = [
    { name: 'preview/old', commit: { sha: 'a' } },
    { name: 'preview/fresh', commit: { sha: 'b' } },
    { name: 'orphan', commit: { sha: 'c' } },
    { name: 'preview/unreadable', commit: { sha: 'gone' } },
    // The test site's permanent branch (JUL-511) is as old as its last publish.
    { name: 'preview/test-site', commit: { sha: 'c' } },
  ];
  const warnings = await previewWarnings(branches, async sha => dates[sha] ?? Promise.reject(new Error('404')), now);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /^preview\/old has had no commit for 25 hours/);
  assert.match(warnings[1], /^preview\/unreadable: its age could not be read \(404\)/);
});

test('the branch a live check pushes for its run needs no pull request, by that exact name only', () => {
  const branches = [{ name: 'temp-live-check' }, { name: 'temp-live-check-2' }, { name: 'temp-live-check/x' }];
  assert.deepEqual(branchesWithoutOpenPullRequests({ branches, pulls: [], repository }), ['temp-live-check-2', 'temp-live-check/x']);
});
