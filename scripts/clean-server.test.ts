// What `pnpm clean-server` may delete and what it must leave. The facts are written by hand, and
// the symlink case uses real links in a folder of its own.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  disk, ghCommand, judgeWorktree, openPull, parseArgs, parsePulls, parseWorktrees, rebuildable, refusal, sessionFolder,
  type Pull, type WorktreeFacts,
} from './clean-server-plan.ts';
import { scratchDir } from './scratch-dir.mjs';

const GB = 1024 ** 3;
const HOUR = 3_600_000;
const finished: WorktreeFacts = {
  main: false, locked: false, name: 't3-a', branch: 't3/done', inUse: false, idleMs: 3 * HOUR,
  changes: 0, holdsCheckout: false, hidden: 0, midOperation: false, onGitHub: true, valuables: [],
};
const action = (facts: Partial<WorktreeFacts>) => judgeWorktree({ ...finished, ...facts }).action;

test('arguments: a dry run unless told otherwise', () => {
  assert.equal(parseArgs([]), 'dry-run');
  assert.equal(parseArgs(['--', '--apply']), 'apply');
  assert.equal(parseArgs(['--check']), 'check');
  assert.throws(() => parseArgs(['--check', '--apply']), /usage/);
  assert.throws(() => parseArgs(['--force']), /usage/);
});

test('a finished worktree is removed; one still being worked on is kept', () => {
  assert.equal(action({}), 'remove');
  for (const busy of [
    { main: true }, { locked: true }, { name: 'temp-live-check' }, { branch: 'temp-live-check' },
    { openPull: 7 }, { inUse: true }, { idleMs: HOUR },
  ]) assert.equal(action(busy), 'keep', JSON.stringify(busy));
});

test('work that exists only here is never removed, and a person is told why', () => {
  for (const onlyHere of [{ changes: 1 }, { onGitHub: false }, { midOperation: true }, { holdsCheckout: true }, { hidden: 1 }, { valuables: ['.env.local'] }]) {
    assert.equal(action(onlyHere), 'human', JSON.stringify(onlyHere));
  }
});

test('an open pull request is found by branch, or by the commit of a detached checkout', () => {
  const pulls: Pull[] = [
    { number: 1, headRefName: 't3/open', headRefOid: 'aaa', state: 'OPEN', isCrossRepository: false },
    { number: 2, headRefName: 't3/merged', headRefOid: 'bbb', state: 'MERGED', isCrossRepository: false },
    { number: 3, headRefName: 'main', headRefOid: 'ccc', state: 'OPEN', isCrossRepository: true },
  ];
  const listing = [['/a', 'HEAD x', 'branch refs/heads/t3/open'], ['/b', 'HEAD aaa', 'detached'], ['/c', 'HEAD bbb', 'branch refs/heads/t3/merged'], ['/d', 'HEAD x', 'branch refs/heads/main', 'locked why']];
  const trees = parseWorktrees(listing.map(([path, ...rest]) => [`worktree ${path}`, ...rest, '', ''].join('\0')).join(''));
  assert.deepEqual(trees.map(tree => openPull(tree, pulls)?.number), [1, 1, undefined, undefined]);
  assert.equal(trees[3].locked, true);
});

const plain = (path: string, root = '/tmp') => refusal(path, path, root, root);

test('refuses an empty, relative or unresolved path', () => {
  assert.equal(plain(''), 'empty path');
  assert.equal(plain('   '), 'empty path');
  assert.equal(plain('tmp/julia-1'), 'not a plain absolute path');
  assert.equal(plain('/tmp/julia-1/../..'), 'not a plain absolute path');
  assert.equal(plain('/tmp/julia-1/'), 'not a plain absolute path');
});

test('refuses a path that is too short', () => {
  assert.equal(plain('/'), 'path is too short');
  assert.equal(plain('/opt', '/'), 'path is too short');
});

test('refuses anything outside the folder being cleaned, and the folder itself', () => {
  for (const path of ['/opt/x', '/var/tmp', '/tmp-other/x', '/home/u/Moneypenny/x']) assert.match(plain(path)!, /outside/, path);
  assert.match(plain('/home/u/logs', '/home/u/logs')!, /outside/);
});

test('refuses a symlink that leads out, at the path or above it', () => {
  mkdirSync(scratchDir, { recursive: true });
  const base = realpathSync(mkdtempSync(join(scratchDir, 'clean-server-')));
  try {
    const root = join(base, 'root');
    mkdirSync(join(root, 'real', 'child'), { recursive: true });
    mkdirSync(join(base, 'elsewhere', 'child'), { recursive: true });
    symlinkSync(join(base, 'elsewhere'), join(root, 'out'));
    symlinkSync(root, join(base, 'alias'));
    const check = (path: string, under = root) => refusal(path, realpathSync(path), under, realpathSync(under));
    assert.equal(check(join(root, 'real', 'child')), null);
    assert.match(check(join(root, 'out'))!, /symlink/);
    assert.match(check(join(root, 'out', 'child'))!, /symlink/);
    assert.match(check(join(base, 'alias', 'real'), join(base, 'alias'))!, /symlink/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a session folder is gone only when no folder on disk could have named it', () => {
  const folders: Record<string, string[]> = { '/': ['home', 'root'], '/home': ['u'], '/home/u': ['.t3'], '/home/u/.t3': ['a-b'], '/home/u/.t3/a-b': [] };
  const read = (path: string) => folders[path] ?? null;
  assert.equal(sessionFolder('-home-u--t3-a-b', read), 'exists');
  assert.equal(sessionFolder('-home-u--t3-removed', read), 'gone');
  assert.equal(sessionFolder('-root-secret', read), 'unknown');
  assert.equal(sessionFolder('bundled-skills', read), 'unknown');
  assert.equal(sessionFolder(`-home-${'x'.repeat(200)}`, read), 'unknown');
});

test('only rebuildable folders may be lost with a worktree', () => {
  for (const entry of ['node_modules/', 'a/b/.next/', 'dist/x.js', '.agents/skills/x/.e2e/']) assert.equal(rebuildable(entry), true, entry);
  for (const entry of ['cache/', '.env.local', 'dist', 'next-env.d.ts/', 'mybuild/']) assert.equal(rebuildable(entry), false, entry);
});

test('GitHub is asked about this repository by name, and a cut-off answer is refused', () => {
  const { args, env } = ghCommand({ GH_REPO: 'someone/else', GH_HOST: 'x', PATH: '/bin' });
  assert.equal(args[args.indexOf('--repo') + 1], 'toddwyder/julia-next');
  assert.deepEqual(env, { PATH: '/bin' });
  assert.throws(() => parsePulls(JSON.stringify(Array(10_000).fill({}))), /not complete/);
  assert.throws(() => parsePulls('{"message":"API rate limit exceeded"}'), /not complete/);
});

test('the disk warns above 80% full or under 10 GB free', () => {
  assert.equal(disk({ used: 80 * GB, free: 20 * GB }).warning, undefined);
  assert.match(disk({ used: 81 * GB, free: 19 * GB }).warning!, /81% full/);
  assert.match(disk({ used: 20 * GB, free: 9 * GB }).warning!, /9\.0 GB free/);
});
