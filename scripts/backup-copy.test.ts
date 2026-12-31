// `pnpm -s backup-copy` against a GitHub that lives in memory. The run against the real one is the
// command itself.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { blobSha, describeCopy, fetchCopy, REPOSITORY } from './backup-copy-github.ts';
import { copy, newestLocal, report, type Result } from './backup-copy.ts';
import { backupText, buildBackup, type StoredDocument } from './backup-format.ts';
import { HOUSEHOLD_PROJECT } from './backup-firestore.ts';

const PLACE = { repository: REPOSITORY, branch: 'main' };
const NOW = Date.parse('2026-12-31T12:00:00.000Z');

/** A backup file made at noon UTC on `day`. */
function backupOf(day: string, title = day) {
  const documents: StoredDocument[] = [{ path: 'household/members', fields: {} }, { path: 'recipes/made-up', fields: { title: { stringValue: title } } }];
  const backup = buildBackup(HOUSEHOLD_PROJECT, `${day}T12:00:00.000Z`, documents);
  return { name: `julia-${day}.json`, content: Buffer.from(backupText(backup)), backup };
}

type State = {
  repo: unknown;
  head: string;
  commits: Map<string, { message: string; tree: { sha: string }; parents: string[] }>;
  trees: Map<string, { path: string; mode: string; type: string; sha: string }[]>;
  blobs: Map<string, Buffer>;
  calls: string[];
  /** Answers a call instead, when it returns something. */
  break?: (call: string) => Response | void;
};

function fake() {
  const state: State = {
    repo: { full_name: REPOSITORY, private: true, visibility: 'private', node_id: 'R_1' },
    head: 'c0',
    commits: new Map([['c0', { message: 'Initial commit', tree: { sha: 't0' }, parents: [] }]]),
    trees: new Map([['t0', [{ path: 'README.md', mode: '100644', type: 'blob', sha: 'readme' }]]]),
    blobs: new Map(),
    calls: [],
  };
  const hash = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');
  const fetchImpl = (async (url: string, init: { method: string; body?: string }) => {
    const path = url.replace('https://api.github.com/', '');
    const call = `${init.method} ${path}`;
    state.calls.push(call);
    const broken = state.break?.(call);
    if (broken) return broken;
    const body = init.body ? JSON.parse(init.body) : undefined;
    const answer = (value: unknown, status = 200) => Response.json(value, { status });
    const last = path.split('/').at(-1)!;
    if (call === `GET repos/${REPOSITORY}`) return answer(state.repo);
    if (path.includes('/git/ref/')) return answer({ object: { sha: state.head } });
    if (init.method === 'GET' && path.includes('/git/commits/')) return answer(state.commits.get(last));
    if (init.method === 'GET' && path.includes('/git/trees/')) return answer({ tree: state.trees.get(last), truncated: false });
    if (init.method === 'GET' && path.includes('/git/blobs/')) return answer({ content: state.blobs.get(last)!.toString('base64') });
    if (path.endsWith('/git/blobs')) {
      const content = Buffer.from(body.content, 'base64');
      state.blobs.set(blobSha(content), content);
      return answer({ sha: blobSha(content) }, 201);
    }
    if (path.endsWith('/git/trees')) {
      state.trees.set(hash(body.tree), body.tree);
      return answer({ sha: hash(body.tree) }, 201);
    }
    if (path.endsWith('/git/commits')) {
      state.commits.set(hash(body), { message: body.message, tree: { sha: body.tree }, parents: body.parents });
      return answer({ sha: hash(body) }, 201);
    }
    const [update] = body.variables.input.refUpdates;
    if (update.beforeOid !== state.head) return answer({ errors: [{ message: 'moved' }] });
    state.head = update.afterOid;
    return answer({ data: {} });
  }) as typeof fetch;
  const held = () => state.commits.get(state.head)!;
  const names = () => state.trees.get(held().tree.sha)!.map(file => file.path).sort();
  return { state, github: { token: 't', fetchImpl }, names, held };
}

type Fake = ReturnType<typeof fake>;
const sendIt = (at: Fake, file: ReturnType<typeof backupOf>, now = NOW) => copy(async () => at.github, PLACE, () => file, now);
const sent = (at: Fake) => at.state.calls.filter(call => call.startsWith('POST'));

test('a copy arrives whole, in one commit with no parent, and comes back the same', async () => {
  const at = fake();
  const file = backupOf('2026-12-31');
  const result = await sendIt(at, file);
  assert.equal(result.outcome, 'ok');
  assert.deepEqual(at.names(), ['README.md', 'julia-2026-12-31.json']);
  assert.deepEqual(at.held().parents, []);
  assert.deepEqual((await fetchCopy(at.github, PLACE)).content, file.content);
});

test('nothing is sent unless GitHub says the repository is private, asked just before', async () => {
  const at = fake();
  await sendIt(at, backupOf('2026-12-31'));
  assert.equal(at.state.calls[at.state.calls.findIndex(call => call.endsWith('/git/blobs')) - 1], `GET repos/${REPOSITORY}`);
  const good = { full_name: REPOSITORY, private: true, visibility: 'private', node_id: 'R_1' };
  const answers: (() => Response)[] = [
    ...[{ ...good, private: false, visibility: 'public' }, { ...good, visibility: 'internal' }, { ...good, private: 'true' }, { ...good, full_name: 'someone/else' }, {}]
      .map(answer => () => Response.json(answer)),
    () => Response.json(good, { status: 301 }),
    () => new Response('not json'),
    () => { throw new Error('no network'); },
  ];
  for (const answer of answers) {
    const other = fake();
    other.state.break = call => (call === `GET repos/${REPOSITORY}` ? answer() : undefined);
    const result = await sendIt(other, backupOf('2026-12-31'));
    assert.equal(result.outcome, 'refused');
    assert.deepEqual(sent(other), []);
  }
});

test('a file is dropped only by the 7 daily and 4 weekly rule, never for being gone from this server', async () => {
  const at = fake();
  const days = Array.from({ length: 60 }, (_, n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10));
  // Each send has only its own file, as from a folder that was emptied.
  for (const day of days) assert.ok((await sendIt(at, backupOf(day))).file);
  const kept = at.names().filter(name => name.endsWith('.json'));
  assert.equal(kept.length, 11);
  for (const day of days.slice(-7)) assert.ok(kept.includes(`julia-${day}.json`));
  assert.ok(at.names().includes('README.md'));
});

test('an older file sent again changes nothing, counts as old, and no file is replaced', async () => {
  const at = fake();
  await sendIt(at, backupOf('2026-12-31'));
  const old = await sendIt(at, backupOf('2026-12-29'));
  assert.equal(old.outcome, 'stale');
  assert.match(at.held().message, /newest=2026-12-31T12/);
  const posts = sent(at).length;
  assert.equal((await sendIt(at, backupOf('2026-12-29'))).outcome, 'stale');
  assert.equal(sent(at).length, posts);
  const changed = await sendIt(at, backupOf('2026-12-31', 'another library'));
  assert.equal(changed.file, 'julia-2026-12-31-2.json');
  assert.deepEqual((await fetchCopy(at.github, PLACE, 'julia-2026-12-31.json')).content, backupOf('2026-12-31').content);
});

test('nothing moves when what GitHub holds cannot be read', async () => {
  for (const part of ['/git/ref/', '/git/commits/', '/git/trees/']) {
    const at = fake();
    at.state.break = call => (call.startsWith('GET') && call.includes(part) ? new Response('', { status: 500 }) : undefined);
    assert.equal((await sendIt(at, backupOf('2026-12-31'))).outcome, 'failed');
    assert.deepEqual(sent(at), []);
  }
  const cut = fake();
  cut.state.break = call => (call.includes('/git/trees/') ? Response.json({ tree: [], truncated: true }) : undefined);
  assert.equal((await sendIt(cut, backupOf('2026-12-31'))).outcome, 'failed');
  assert.deepEqual(sent(cut), []);
});

test('a branch that changed since it was read is left as it is', async () => {
  const at = fake();
  at.state.break = call => {
    if (call === 'POST graphql') at.state.head = 'someone-else';
  };
  const result = await sendIt(at, backupOf('2026-12-31'));
  assert.equal(result.outcome, 'failed');
  assert.equal(at.state.head, 'someone-else');
});

test('a daily run some minutes late, or on the 25-hour day, is not stale', async () => {
  const file = backupOf('2026-12-30');
  const hours = (n: number) => Date.parse(file.backup.capturedAt) + n * 3_600_000;
  assert.equal((await sendIt(fake(), file, hours(25.5))).outcome, 'ok');
  assert.equal((await sendIt(fake(), file, hours(26.5))).outcome, 'stale');
});

test('a change made by hand stops the next send until it is accepted, and nothing is overwritten', async () => {
  const edits: ((held: ReturnType<Fake['held']>) => ReturnType<Fake['held']>)[] = [
    // A file added or deleted on github.com: a commit on top.
    () => ({ message: 'Delete julia-2026-12-31.json', tree: { sha: 'hand' }, parents: ['before'] }),
    // The tool's own message kept, over other files.
    held => ({ ...held, tree: { sha: 'hand' } }),
    () => ({ message: 'rewritten', tree: { sha: 'hand' }, parents: [] }),
  ];
  for (const edit of edits) {
    const at = fake();
    await sendIt(at, backupOf('2026-12-30'));
    at.state.trees.set('hand', [{ path: 'julia-2026-12-30.json', mode: '100644', type: 'blob', sha: 'edited' }]);
    at.state.commits.set('h', edit(at.held()));
    at.state.head = 'h';
    const posts = sent(at).length;
    assert.equal((await sendIt(at, backupOf('2026-12-31'))).outcome, 'refused');
    assert.equal(sent(at).length, posts);
    assert.equal(at.state.head, 'h');
    const accepted = await copy(async () => at.github, PLACE, () => backupOf('2026-12-30'), NOW, true);
    // The hand's file stays; the tool's own copy goes beside it.
    assert.equal(accepted.file, 'julia-2026-12-30-2.json');
    assert.deepEqual(at.names(), ['julia-2026-12-30-2.json', 'julia-2026-12-30.json']);
    assert.equal((await sendIt(at, backupOf('2026-12-31'))).outcome, 'ok');
  }
});

test('a file with no recipes, no member list or a document that cannot be restored is not sent', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'julia-copy-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const members: StoredDocument = { path: 'household/members', fields: {} };
  const recipe: StoredDocument = { path: 'recipes/made-up', fields: {} };
  const bad = [[members], [recipe], [members, recipe, { path: 'recipes/other', fields: { title: { unknownValue: 'x' } } }]];
  for (const documents of bad) {
    // The checksum of each is right.
    writeFileSync(join(folder, 'julia-2026-12-31.json'), backupText(buildBackup(HOUSEHOLD_PROJECT, '2026-12-31T12:00:00.000Z', documents)));
    const at = fake();
    const result = await copy(async () => at.github, PLACE, () => newestLocal(folder), NOW);
    assert.equal(result.outcome, 'refused');
    assert.deepEqual(at.state.calls, []);
  }
});

test('when the newest household file fails its checks, an older one is sent and the run still fails', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'julia-copy-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const good = backupOf('2026-12-31');
  writeFileSync(join(folder, good.name), good.content);
  const damaged = good.content.toString().replace('made-up', 'edited');
  const empty = backupText(buildBackup(HOUSEHOLD_PROJECT, '2026-12-31T13:00:00.000Z', []));
  for (const later of [damaged, empty]) {
    writeFileSync(join(folder, 'julia-2026-12-31-2.json'), later);
    const at = fake();
    const result = await copy(async () => at.github, PLACE, () => newestLocal(folder), NOW);
    assert.equal(result.outcome, 'failed');
    assert.match(result.message, /julia-2026-12-31-2\.json/);
    assert.deepEqual(at.names(), ['README.md', good.name]);
  }
  // A bad file older than the newest good one holds nothing back.
  rmSync(join(folder, 'julia-2026-12-31-2.json'));
  writeFileSync(join(folder, 'julia-2026-12-30.json'), damaged);
  assert.equal((await copy(async () => fake().github, PLACE, () => newestLocal(folder), NOW)).outcome, 'ok');
});

test('only a household backup that passes its checks is sent', async () => {
  const good = backupOf('2026-12-29');
  const at = fake();
  const refused = await copy(async () => at.github, PLACE, () => { throw new Error('The SHA-256 does not match'); });
  assert.equal(refused.outcome, 'refused');
  const made = buildBackup('julia-made-up', good.backup.capturedAt, []);
  assert.equal((await copy(async () => at.github, PLACE, () => ({ name: good.name, content: Buffer.from(backupText(made)), backup: made }))).outcome, 'refused');
  assert.deepEqual(at.state.calls, []);
});

test('every run is reported to Axiom, and all but ok to Sentry', async () => {
  const seen: string[] = [];
  const senders = {
    axiom: async (name: string, _keys: string[], fields: Record<string, unknown>) => (seen.push(`${name} ${fields.outcome}`), { status: 'sent' as const }),
    sentry: async (error: unknown) => (seen.push((error as Error).message), { status: 'sent' as const }),
  };
  for (const outcome of ['ok', 'refused', 'failed', 'stale'] as const) await report({ outcome, message: '' } as Result, { VERCEL_ENV: 'production' }, senders);
  assert.deepEqual(seen, [
    'julia-next.backup-copy ok',
    'julia-next.backup-copy refused', 'julia-next: backup copy refused',
    'julia-next.backup-copy failed', 'julia-next: backup copy failed',
    'julia-next.backup-copy stale', 'julia-next: backup copy stale',
  ]);
});

test('observe says STALE from 26 hours after the newest copy was backed up, however it got there', () => {
  const say = (newest: string | undefined, byHand = false) => describeCopy({ newest, byHand }, NOW);
  assert.doesNotMatch(say('2026-12-30T10:00:00.000Z'), /STALE/);
  assert.match(say('2026-12-30T09:59:59.000Z'), /STALE, the newest was backed up/);
  assert.match(say(undefined), /STALE, there is none/);
  assert.match(say('2026-12-31T00:00:00.000Z', true), /CHANGED BY HAND/);
});
