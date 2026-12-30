import assert from 'node:assert/strict';
import test from 'node:test';

import { guard, mergeProblems, run, type Deps, type Pull } from './may-auto-merge.ts';

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const BODY = '## Proof\n### Real action\nRan it.\n### Evidence\n- /tmp/a.png\n### Why this proves it is done\nIt shows it.\n### Not proven\nNothing else.';

const review = (fixes = 'None', sha = HEAD.slice(0, 8), createdAt = '2026-12-30T01:00:00Z', association = 'COLLABORATOR') => ({
  body: `## Proof review\nReviewed commit: \`${sha}\`\n### Fixes within the approved sentence\n${fixes}\n### Suggestions for Todd\nNone`,
  createdAt, association,
});

const pull = (over: Partial<Pull> = {}): Pull => ({
  state: 'OPEN', isDraft: false, baseRefName: 'main', headRefOid: HEAD, headRefName: 't3/jul-1', title: 'fix: a thing (JUL-1)',
  body: BODY, autoMerge: false, bot: false, files: ['app/page.tsx'], comments: [review()], checks: [{ name: 'checks', passed: true }], ...over,
});

const refuses = (over: Partial<Pull>, reason: RegExp) => assert.match(mergeProblems(pull(over)).join('\n'), reason);

test('a clean review of the head, a filled Proof section and green checks may merge', () => {
  assert.deepEqual(mergeProblems(pull()), []);
});

test('it refuses a head the newest review did not read', () => {
  refuses({ headRefOid: 'ffffffff00000000' }, /the head is now ffffffff/);
  refuses({ comments: [review(), review('None', '0123456789ab', '2026-12-30T02:00:00Z')] }, /read 01234567/);
  refuses({ comments: [{ ...review(), body: review().body.replace(/Reviewed commit.*\n/, '') }] }, /no "Reviewed commit/);
  refuses({ comments: [] }, /No "## Proof review"/);
});

test('it refuses open fixes, and counts no comment from a stranger to this public repository', () => {
  refuses({ comments: [review('- The button does nothing.')] }, /asks for fixes/);
  refuses({ comments: [review('None', HEAD, '2026-12-30T01:00:00Z', 'NONE')] }, /No "## Proof review"/);
  assert.deepEqual(mergeProblems(pull({ comments: [review(), review('- Block it.', HEAD, '2026-12-30T02:00:00Z', 'NONE')] })), []);
});

test('it refuses an empty Proof section, a failed or missing check and a closed or draft pull request', () => {
  refuses({ body: '' }, /no "## Proof" section/);
  refuses({ checks: [{ name: 'checks', passed: true }, { name: 'web', passed: false }] }, /Not green: web/);
  refuses({ checks: [] }, /has not reported/);
  refuses({ state: 'MERGED' }, /merged/);
  refuses({ isDraft: true }, /draft/);
  refuses({ baseRefName: 'other' }, /not main/);
});

test('it refuses a change to firestore.rules and JUL-511 step 4, and no other step', () => {
  refuses({ files: ['firestore.rules'] }, /firestore\.rules/);
  refuses({ title: 'feat(release): the release check (JUL-511 step 4)' }, /step 4/);
  refuses({ headRefName: 't3/jul-511-step4-release' }, /step 4/);
  assert.deepEqual(mergeProblems(pull({ title: 'feat: a test Julia (JUL-511 step 2)', headRefName: 't3/jul-511-step2-site' })), []);
});

function deps(found: Pull | Error, over: Partial<Deps> = {}) {
  const calls: string[] = [];
  return {
    calls,
    pull: async () => { if (found instanceof Error) throw found; return found; },
    enable: async (number: number, head: string) => { calls.push(`enable ${number} ${head}`); },
    disable: async (number: number) => { calls.push(`disable ${number}`); },
    report: async (stage: string) => { calls.push(`report ${stage}`); },
    say: () => {},
    ...over,
  };
}

test('--enable asks for the reviewed commit only, and never when it may not', async () => {
  const may = deps(pull());
  assert.equal(await run(['7', '--enable'], may), 0);
  assert.deepEqual(may.calls, [`enable 7 ${HEAD}`]);
  const not = deps(pull({ comments: [] }));
  assert.equal(await run(['7', '--enable'], not), 1);
  assert.deepEqual(not.calls, []);
});

test('--revoke switches auto-merge off for an unreviewed head and leaves a cleared one on', async () => {
  const pushed = deps(pull({ autoMerge: true, headRefOid: 'ffffffff00000000', checks: [] }));
  assert.equal(await run(['7', '--revoke'], pushed), 0);
  assert.deepEqual(pushed.calls, ['disable 7']);
  // Checks still running are no reason to switch it off.
  const cleared = deps(pull({ autoMerge: true, checks: [{ name: 'checks', passed: false }] }));
  assert.equal(await run(['7', '--revoke'], cleared), 0);
  assert.deepEqual(cleared.calls, []);
});

test('a failure to read or to switch off is reported and ends 2, even when the report fails', async () => {
  const unread = deps(new Error('GitHub answered 502'));
  assert.equal(await run(['7'], unread), 2);
  assert.deepEqual(unread.calls, ['report auto-merge-read']);
  const stuck = deps(pull({ autoMerge: true, comments: [] }), {
    disable: async () => { throw new Error('refused'); },
    report: async () => { throw new Error('no token'); },
  });
  assert.equal(await run(['7', '--revoke'], stuck), 2);
});

const event = (sha: string) => ({ pull_request: { number: 7, head: { sha } } });

test('the guard fails only an uncleared head with auto-merge on, and leaves a bot alone', async () => {
  const unreviewed = { autoMerge: true, comments: [] };
  const on = deps(pull(unreviewed));
  assert.equal(await guard(event(HEAD), on), 1);
  assert.deepEqual(on.calls, []);
  assert.equal(await guard(event(HEAD), deps(pull({ ...unreviewed, autoMerge: false }))), 0);
  assert.equal(await guard(event(HEAD), deps(pull({ ...unreviewed, bot: true }))), 0);
  assert.equal(await guard(event(HEAD), deps(pull({ autoMerge: true }))), 0);
});

test('the guard judges the commit its run was started by, when GitHub still answers with the one before', async () => {
  // The pushed commit is unreviewed; the answer is the head before it, which its review clears.
  const stale = pull({ autoMerge: true });
  assert.equal(await guard(event('f'.repeat(40)), deps(stale)), 1);
});
