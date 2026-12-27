// The names and numbers `pnpm clean-server` decides by.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  disk, ghCommand, isCheckoutName, isJuliaSession, isRebuildable, isRunName, isTempName, isUtf8, parseArgs, parseMounts,
  parsePulls, parseWorktrees, pullRefusal, sessionPrefixes, type Pull,
} from './clean-server-plan.ts';

const GB = 1024 ** 3;

test('arguments: a dry run unless told otherwise', () => {
  assert.equal(parseArgs([]), 'dry-run');
  assert.equal(parseArgs(['--', '--apply']), 'apply');
  assert.equal(parseArgs(['--check']), 'check');
  assert.throws(() => parseArgs(['--check', '--apply']), /usage/);
  assert.throws(() => parseArgs(['--force']), /usage/);
});

test('only the exact temp names Julia tooling makes', () => {
  for (const name of ['firebase-session-05e6Es', 'lockfiles-npm-AbC123', 'playwright-artifacts-x1Y2z3', 'julia-triage-AAAAAA']) {
    assert.equal(isTempName(name), true, name);
  }
  for (const name of ['julia-review-765', 'julia-pr794-review.NeQQ5K', 'firebase-session-05e6E', 'firebase-session-05e6Es1', 'firebase-session-05e.Es', 'lockfiles-mine-AbC123', 'x-firebase-session-05e6Es', 'claude-1000']) {
    assert.equal(isTempName(name), false, name);
  }
});

test('only verify-julia run folders, by the names it gives them', () => {
  assert.equal(isCheckoutName('ae3686c7b520f2f2'), true);
  assert.equal(isRunName('2026-12-26T22-56-17-031Z-9199a3'), true);
  for (const name of ['ae3686c7', 'notes', '..']) assert.equal(isCheckoutName(name), false, name);
  for (const name of ['run.json', '2026-12-26', 'keep-2026-12-26T22-56-17-031Z-9199a3']) assert.equal(isRunName(name), false, name);
});

test('reported sessions are Julia ones only', () => {
  const prefixes = sessionPrefixes('/home/u', '/home/u/scratch');
  assert.equal(isJuliaSession('-home-u--t3-worktrees-julia-next-t3-a', prefixes), true);
  assert.equal(isJuliaSession('-home-u--t3-worktrees-Moneypenny-t3-a', prefixes), false);
  assert.equal(isJuliaSession('-home-u-scratch-moneypenny-review', prefixes), false);
});

test('worktree paths and mount points are read whole', () => {
  assert.deepEqual(parseWorktrees('worktree /a\nb\0HEAD x\0branch refs/heads/t3/x\0\0worktree /c\0HEAD y\0detached\0\0'),
    [{ path: '/a\nb', head: 'x', branch: 't3/x', locked: false }, { path: '/c', head: 'y', branch: undefined, locked: false }]);
  assert.deepEqual(parseMounts('36 35 98:0 / /mnt/a\\040b rw - ext4 /dev/root rw\n'), ['/mnt/a b']);
  assert.equal(isUtf8(Buffer.from('é')), true);
  assert.equal(isUtf8(Buffer.from([0x61, 0x80])), false);
});

test('the disk warns above 85% full or under 10 GB free', () => {
  assert.equal(disk({ used: 85 * GB, free: 15 * GB }).warning, undefined);
  assert.match(disk({ used: 86 * GB, free: 14 * GB }).warning!, /86% full/);
  assert.match(disk({ used: 40 * GB, free: 9 * GB }).warning!, /9\.0 GB free/);
});

test('only a finished pull request ending at the checked out commit lets a worktree go', () => {
  const tree = { path: '/t', head: 'aaa', branch: 'x', locked: false };
  const pull = (state: string, more: Partial<Pull> = {}): Pull => ({ number: 1, headRefName: 'x', headRefOid: 'aaa', state, isCrossRepository: false, ...more });
  for (const state of ['MERGED', 'CLOSED']) assert.equal(pullRefusal(tree, [pull(state)]), null);
  assert.match(pullRefusal(tree, [])!, /no merged or closed/);
  assert.match(pullRefusal(tree, [pull('OPEN')])!, /open/);
  assert.match(pullRefusal(tree, [pull('MERGED'), pull('OPEN', { headRefOid: 'b' })])!, /open/);
  assert.match(pullRefusal(tree, [pull('MERGED', { headRefOid: 'b' })])!, /not the PR/);
  assert.match(pullRefusal(tree, [pull('MERGED', { headRefName: 'y' })])!, /no merged or closed/);
  assert.match(pullRefusal(tree, [pull('MERGED', { isCrossRepository: true })])!, /no merged or closed/);
  assert.match(pullRefusal({ ...tree, branch: undefined }, [pull('MERGED')])!, /detached/);
});

test('only these ignored entries, at the root of a worktree, may be lost', () => {
  for (const entry of ['node_modules/', '.next/', 'next-env.d.ts', 'tsconfig.tsbuildinfo', 'firebase-debug.log', 'firestore-debug.log', 'ui-debug.log', '.emulators-1.json', '.agents/skills/verify-julia/.e2e/']) {
    assert.equal(isRebuildable(entry), true, entry);
  }
  for (const entry of ['build/', 'dist/', 'node_modules', 'a/node_modules/', '.agents/skills/verify-julia/.e2e', '.agents/skills/verify-julia/.e2e-keep/', 'x/.agents/skills/verify-julia/.e2e/', '.agents/', 'other/.e2e/', 'sub/next-env.d.ts', 'notes-debug.log', '.env.local', '.emulators.json']) {
    assert.equal(isRebuildable(entry), false, entry);
  }
});

test('GitHub is asked about this repository by name, and a cut-off answer is refused', () => {
  const { args, env } = ghCommand({ GH_REPO: 'someone/else', GH_HOST: 'x', PATH: '/bin' });
  assert.equal(args[args.indexOf('--repo') + 1], 'toddwyder/julia-next');
  assert.deepEqual(env, { PATH: '/bin' });
  assert.throws(() => parsePulls(JSON.stringify(Array(10_000).fill({}))), /not complete/);
  assert.throws(() => parsePulls('{"message":"API rate limit exceeded"}'), /not complete/);
});
