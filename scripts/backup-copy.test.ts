// What `pnpm -s backup-copy` decides, on plain data. The calls it makes are proven by running the
// command on the practice repository.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import {
  arrived, commitMessage, describeCopy, heldBy, latestName, listedWhole, mayGo, nameFor, nextFiles, pickBackup, privateId,
  REPOSITORY, reportOf, wholeBackup, type Commit, type Entry,
} from './backup-copy-plan.ts';
import { backupText, buildBackup, type StoredDocument } from './backup-format.ts';
import { HOUSEHOLD_PROJECT } from './backup-firestore.ts';
import { lookAgain } from './backup-copy-github.ts';

const members: StoredDocument = { path: 'household/members', fields: {} };
const recipe: StoredDocument = { path: 'recipes/made-up', fields: {} };

/** A backup file made at noon UTC on `day`. */
function fileOf(day: string, documents = [members, recipe], name = `julia-${day}.json`, project = HOUSEHOLD_PROJECT) {
  return { name, content: Buffer.from(backupText(buildBackup(project, `${day}T12:00:00.000Z`, documents))) };
}
const damaged = (name: string) => ({ name, content: Buffer.from(fileOf('2026-12-31').content.toString().replace('made-up', 'edited')) });
const entry = (path: string, sha = path): Entry => ({ path, mode: '100644', type: 'blob', sha });

test('the repository is private only when the answer says so in every part', () => {
  const good = { full_name: REPOSITORY, private: true, visibility: 'private', node_id: 'R_1' };
  assert.equal(privateId(good, REPOSITORY), 'R_1');
  const unclear = [
    { ...good, private: false, visibility: 'public' }, { ...good, private: 'true' }, { ...good, visibility: 'internal' },
    { ...good, visibility: undefined }, { ...good, full_name: 'someone/else' }, { ...good, node_id: undefined }, {}, null, undefined, 'private',
  ];
  for (const answer of unclear) assert.equal(privateId(answer, REPOSITORY), undefined, JSON.stringify(answer));
});

test('a listing that is cut short, or that does not say, or that holds a folder, is not the whole of it', () => {
  const tree = [entry('julia-2026-12-31.json')];
  assert.equal(listedWhole({ truncated: false, tree }), true);
  assert.equal(listedWhole({ truncated: true, tree }), false);
  assert.equal(listedWhole({ tree }), false);
  assert.equal(listedWhole({ truncated: false, tree: [{ ...tree[0], type: 'tree' }] }), false);
});

test('a branch is changed by hand unless its one commit names its own tree, or holds no copy yet', () => {
  const tree = { sha: 't1' };
  const ours = { message: commitMessage({ newest: undefined }, '2026-12-30T12:00:00.000Z', 't1'), tree, parents: [] };
  const files = [entry('julia-2026-12-30.json')];
  assert.equal(heldBy('c', ours, files).byHand, false);
  assert.equal(heldBy('c', ours, files).newest, '2026-12-30T12:00:00.000Z');
  assert.equal(heldBy('c', { message: 'Initial commit', tree, parents: [] }, [entry('README.md')]).byHand, false);
  // A commit on top, the message kept over other files, a rewrite, and every copy deleted.
  const changed: [Commit, Entry[]][] = [
    [{ ...ours, parents: ['c0'] }, files],
    [{ ...ours, tree: { sha: 'hand' } }, files],
    [{ message: 'rewritten', tree, parents: [] }, files],
    [{ message: 'Delete julia-2026-12-30.json', tree, parents: ['c0'] }, []],
  ];
  for (const [commit, held] of changed) assert.equal(heldBy('c', commit, held).byHand, true, commit.message);
});

test('the commit keeps the time of the newest backup when an older one is sent', () => {
  const held = { newest: '2026-12-31T12:00:00.000Z' };
  assert.match(commitMessage(held, '2026-12-29T12:00:00.000Z', 't'), /newest=2026-12-31T12/);
  assert.match(commitMessage(held, '2027-01-01T12:00:00.000Z', 't'), /newest=2027-01-01T12/);
});

test('no file is replaced: another file of the same name takes the next one', () => {
  const held = [entry('julia-2026-12-31.json', 'a'), entry('julia-2026-12-31-2.json.gz', 'b')];
  const takes = (files: Entry[], packed: string, plain: string) => nameFor(files, 'julia-2026-12-31.json', { packed, plain }).path;
  assert.equal(takes(held, 'x', 'y'), 'julia-2026-12-31-3.json.gz');
  assert.equal(takes([], 'x', 'y'), 'julia-2026-12-31.json.gz');
});

test('a copy already on the branch keeps its entry and its sha, plain or packed', () => {
  const held = [entry('julia-2026-12-31.json', 'plain-a'), entry('julia-2026-12-31-2.json.gz', 'packed-b')];
  const sent = (packed: string, plain: string) => nameFor(held, 'julia-2026-12-31.json', { packed, plain });
  assert.deepEqual(sent('packed-a', 'plain-a'), { path: 'julia-2026-12-31.json', sha: 'plain-a', there: true });
  assert.deepEqual(sent('packed-b', 'plain-b'), { path: 'julia-2026-12-31-2.json.gz', sha: 'packed-b', there: true });
  // What a send that takes over a branch changed by hand lists is what was there.
  for (const { path, sha } of [sent('packed-a', 'plain-a'), sent('packed-b', 'plain-b')]) {
    assert.deepEqual(nextFiles(held, path, sha).toSorted((a, b) => (a.path < b.path ? -1 : 1)), held.toSorted((a, b) => (a.path < b.path ? -1 : 1)));
  }
});

test('a file is dropped only by the 7 daily and 4 weekly rule', () => {
  const day = (n: number) => `julia-${new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)}.json`;
  let held = [entry('README.md')];
  // Each send brings only its own file, as from a folder that was emptied.
  for (let n = 0; n < 60; n += 1) held = nextFiles(held, day(n), 's');
  const kept = held.map(file => file.path).sort();
  // 1 January 2026 is a Thursday: the newest day of each of the four weeks before the last 7 days.
  assert.deepEqual(kept, ['README.md', '2026-02-01', '2026-02-08', '2026-02-15', '2026-02-22', ...[23, 24, 25, 26, 27, 28].map(d => `2026-02-${d}`), '2026-03-01']
    .map(name => (name.startsWith('2') ? `julia-${name}.json` : name)).sort());
});

test('a plain copy made before is dropped like any other, among the packed ones', () => {
  const day = (n: number) => `julia-2027-01-${String(n).padStart(2, '0')}.json.gz`;
  let held = [entry('julia-2026-12-30.json')];
  for (let n = 1; n <= 28; n += 1) held = nextFiles(held, day(n), 's');
  assert.equal(held.some(file => file.path === 'julia-2026-12-30.json'), false);
  assert.equal(held.length, 11);
});

test('the latest name is the last day, then the last run of it', () => {
  assert.equal(latestName(['README.md', 'julia-2026-12-31-10.json', 'julia-2026-12-31-9.json', 'julia-2026-12-30.json']), 'julia-2026-12-31-10.json');
  assert.equal(latestName(['julia-2026-12-30.json', 'julia-2026-12-31.json.gz']), 'julia-2026-12-31.json.gz');
  assert.equal(latestName(['README.md']), undefined);
});

test('the newest household backup that passes its checks is the one sent', () => {
  const other = fileOf('2027-01-01', [members, recipe], 'julia-2027-01-01.json', 'julia-made-up');
  const chosen = pickBackup([fileOf('2026-12-30'), fileOf('2026-12-31'), other]);
  assert.equal(chosen?.name, 'julia-2026-12-31.json');
  assert.equal(chosen?.passedOver, undefined);
  assert.equal(pickBackup([other]), undefined);
});

test('a file with no recipes, no member list or a document that cannot be restored is not sent', () => {
  const unstorable = { path: 'recipes/other', fields: { title: { unknownValue: 'x' } } };
  for (const documents of [[members], [recipe], [members, recipe, unstorable]]) {
    // The checksum of each is right.
    const file = fileOf('2026-12-31', documents);
    assert.throws(() => wholeBackup(file.name, file.content), /julia|recipes|household|Document/);
    assert.throws(() => pickBackup([file]), /julia-2026-12-31\.json failed its checks/);
  }
  assert.throws(() => pickBackup([damaged('julia-2026-12-31.json')]), /SHA-256/);
  assert.throws(() => pickBackup([{ name: 'julia-2026-12-31.json', content: new Error('It is not a file') }]), /not a file/);
});

test('a newer household file that fails its checks is named, and an older one does not count', () => {
  const good = fileOf('2026-12-31');
  for (const later of [damaged('julia-2026-12-31-2.json'), fileOf('2027-01-01', [members])]) {
    const chosen = pickBackup([good, later])!;
    assert.equal(chosen.name, good.name);
    assert.match(chosen.passedOver!, new RegExp(`^${later.name} failed its checks`));
    assert.equal(arrived(chosen, good.name, Date.parse('2026-12-31T13:00:00.000Z')).outcome, 'failed');
  }
  assert.equal(pickBackup([good, damaged('julia-2026-12-30.json')])?.passedOver, undefined);
});

test('where the household’s copies are, only the household’s backups go', () => {
  assert.equal(mayGo({ repository: REPOSITORY, branch: 'main' }, HOUSEHOLD_PROJECT), true);
  assert.equal(mayGo({ repository: REPOSITORY, branch: 'main' }, 'julia-made-up'), false);
  assert.equal(mayGo({ repository: REPOSITORY, branch: 'proof' }, 'julia-made-up'), true);
});

test('a copy counts as old 26 hours after its backup, so a late daily run does not', () => {
  const file = fileOf('2026-12-30');
  const chosen = wholeBackup(file.name, file.content);
  const after = (hours: number) => arrived(chosen, file.name, Date.parse(chosen.backup.capturedAt) + hours * 3_600_000).outcome;
  assert.equal(after(25.5), 'ok');
  assert.equal(after(26.5), 'stale');
});

test('every outcome is an event', () => {
  assert.deepEqual(reportOf('failed'), { name: 'julia-next.backup-copy', fields: { action: 'copy', outcome: 'failed' } });
});

test('observe says STALE from 26 hours after the newest copy was backed up, however it got there', () => {
  const now = Date.parse('2026-12-31T12:00:00.000Z');
  const say = (newest: string | undefined, byHand = false) => describeCopy({ newest, byHand }, now);
  assert.doesNotMatch(say('2026-12-30T10:00:00.000Z'), /STALE/);
  assert.match(say('2026-12-30T09:59:59.000Z'), /STALE, the newest was backed up/);
  assert.match(say(undefined), /STALE, there is none/);
  assert.match(say('2026-12-31T00:00:00.000Z', true), /CHANGED BY HAND/);
});

/** Looks that see the copy from the `seenFrom`th on, with the waits added up instead of waited. */
async function lookingFrom(seenFrom: number) {
  let asked = 0;
  let waited = 0;
  const said = await lookAgain(async () => ++asked >= seenFrom, async ms => { waited += ms; });
  return { ...said, waited };
}

test('a copy seen only a moment later is found, and the looks are counted', async () => {
  assert.deepEqual(await lookingFrom(1), { looks: 1, found: true, waited: 0 });
  assert.deepEqual(await lookingFrom(3), { looks: 3, found: true, waited: 3_000 });
});

test('a copy still not seen after 20 seconds of looking is not found', async () => {
  assert.deepEqual(await lookingFrom(Infinity), { looks: 6, found: false, waited: 20_000 });
});

test('restore reads a copy downloaded by hand, still packed', t => {
  const folder = mkdtempSync(join(tmpdir(), 'julia-copy-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const many = Array.from({ length: 500 }, (_, n) => ({ path: `recipes/made-up-${n}`, fields: {} }));
  const packed = join(folder, 'julia-2026-12-31.json.gz');
  writeFileSync(packed, gzipSync(fileOf('2026-12-31', many).content));
  const said = spawnSync(process.execPath, [join(import.meta.dirname, 'restore.ts'), packed, '--project', 'julia-made-up'], { encoding: 'utf8' });
  // It was read and checked: the refusal is about its size.
  assert.match(said.stderr, /it takes 2 commits/);
});
