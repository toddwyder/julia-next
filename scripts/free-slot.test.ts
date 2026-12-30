import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';

import { cardFrom, prJob } from './free-slot-board.ts';
import { withHook } from './free-slot-install.ts';
import { builders, decide, emptyState, type Card, type Snapshot, type State, type Task } from './free-slot-plan.ts';
import { openT3 } from './free-slot-t3.ts';
import { atStop, saveReason, type Deps } from './free-slot.ts';

const folder = mkdtempSync(join(tmpdir(), 'julia-free-slot-'));
after(() => rmSync(folder, { recursive: true, force: true }));

const NOW = Date.parse('2026-12-30T06:25:00Z');
const at = (time: string) => `2026-12-30T${time}.000Z`;
const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', thread: 'b1', parent: 'now', title: 'JUL-506 sent back', prompt: '', driver: 'claudeAgent', open: true, lastActivity: NOW, command: null, ...over,
});
const card = (id: string, over: Partial<Card> = {}): Card => ({
  id, title: `title of ${id}`, order: 1, mark: 'm1', labels: [], waitsFor: [], openPr: false, mergedPr: false, ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  now: NOW, freeMemoryGb: 3, tasks: [], reports: [], prs: [], cards: [card('JUL-513')], lastFinish: 0, ...over,
});
const told = (snapshot: Snapshot, state: State = emptyState()) => {
  const decision = decide(snapshot, state, 'save:');
  assert.ok(decision.stop, decision.stop ? '' : decision.why);
  return decision;
};
const ends = (snapshot: Snapshot, state: State = emptyState()) => {
  const decision = decide(snapshot, state, 'save:');
  assert.equal(decision.stop, false, decision.stop ? decision.reason : '');
  return decision.stop ? '' : decision.why;
};

test('names reports, then reviews and fixes, then the next approved cards, one per free slot', () => {
  const { reason } = told(snap({
    tasks: [task()],
    cards: [card('JUL-515', { order: 3 }), card('JUL-508', { order: 2 }), card('JUL-513', { order: 1 })],
    reports: [{ task: 'r1', thread: 'old-child', title: 'JUL-510 shopping' }],
    prs: [{ number: 861, title: 'fix (JUL-512)', head: 'abc', job: 'review' }],
  }));
  const lines = reason.split('\n').filter(line => /^\d\./.test(line));
  assert.deepEqual(lines.map(line => /\[(.*)\]$/.exec(line)![1]), ['JUL-510', 'JUL-512', 'JUL-513', 'JUL-508']);
});

test('ends normally when the slots are busy, memory is short or nothing approved is ready', () => {
  const three = ['a', 'b', 'c'].map(thread => task({ thread }));
  assert.match(ends(snap({ tasks: three })), /busy/);
  assert.match(ends(snap({ freeMemoryGb: 1.9 })), /memory/);
  assert.match(ends(snap({ cards: [] })), /no approved card/);
});

test('leaves out parked, unapproved, waiting, already open and already started cards', () => {
  ends(snap({ cards: [
    card('JUL-1', { labels: ['Parked'] }), card('JUL-2', { labels: ['Needs your sentence'] }),
    card('JUL-3', { waitsFor: ['JUL-9'] }), card('JUL-4', { openPr: true }), card('JUL-506'),
  ], tasks: [task({ title: 'Read /tmp/julia-briefs/jul-506-sent-back.md' })] }));
});

test('a reviewer takes no slot, and a quiet builder with no command is stalled and named', () => {
  const tasks = [
    task({ thread: 'review', title: 'Proof review JUL-510', driver: 'antigravity' }),
    task({ thread: 'testing', lastActivity: NOW - 3_600_000, command: 'pnpm test:e2e' }),
    task({ thread: 'quiet', title: 'JUL-517', lastActivity: NOW - 6 * 60_000 }),
  ];
  const found = builders({ now: NOW, tasks });
  assert.deepEqual([found.working.map(one => one.thread), found.stalled.map(one => one.thread)], [['testing'], ['quiet']]);
  assert.match(told(snap({ tasks })).reason, /Stalled.*"JUL-517" \(thread quiet\), no activity for 6 minutes/);
});

test('holds only once for the same thing, and again when a builder finishes', () => {
  const first = told(snap({ tasks: [task()] }));
  const state = { ...emptyState(), lastStop: first.signature };
  assert.match(ends(snap({ tasks: [task()] }), state), /already told/);
  told(snap({ tasks: [] }), state);
});

test('a saved reason holds until the card changes or a builder finishes', () => {
  const state = { ...emptyState(), reasons: { 'JUL-513': { why: 'waits', mark: 'm1', at: 100 } } };
  ends(snap({ lastFinish: 90 }), state);
  told(snap({ lastFinish: 110 }), state);
  told(snap({ cards: [card('JUL-513', { mark: 'm2' })] }), state);
});

/** A database with the tables and columns the check reads, holding the cases of 29 Dec. */
function t3Fixture(): string {
  const file = join(folder, 'state.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE scheduled_tasks (title, thread_id);
    CREATE TABLE orchestration_v2_projection_threads (thread_id, title, created_at);
    CREATE TABLE orchestration_v2_projection_subagents (subagent_id, thread_id, child_thread_id, origin, status, driver, started_at, completed_at, payload_json);
    CREATE TABLE orchestration_v2_projection_runs (thread_id, status, requested_at);
    CREATE TABLE orchestration_v2_projection_provider_threads (thread_id, payload_json);
    CREATE TABLE orchestration_v2_projection_turn_items (thread_id, type, status, updated_at);
    CREATE TABLE orchestration_v2_projection_messages (thread_id, payload_json);
    INSERT INTO scheduled_tasks VALUES ('Julia error loop: daily check', 'now');
  `);
  const thread = db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?)');
  thread.run('old', 'Julia: continue from handoff 14 (30 Dec)', at('01:00:00'));
  thread.run('now', 'Julia: continue from handoff 16 (30 Dec)', at('06:00:00'));
  const child = (id: string, title: string, status: string, completed: string | null, parent = 'old') => {
    thread.run(id, title, at('02:00:00'));
    db.prepare(`INSERT INTO orchestration_v2_projection_subagents VALUES (?, ?, ?, 'app_owned', ?, 'claudeAgent', ?, ?, '{}')`)
      .run(`task-${id}`, parent, id, status, at('02:00:00'), completed);
  };
  // JUL-510's builder finished at 10:13 PM Pacific, under the coordinator before this one.
  child('b510', 'JUL-510 shopping', 'completed', at('06:13:00'));
  child('b506', 'JUL-506 sent back', 'running', null);
  child('told', 'JUL-437 amounts', 'completed', at('06:14:00'));
  child('early', 'JUL-502 pantry', 'completed', at('03:00:00'));
  db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?)').run('now', '{"text":"Builder report from thread told"}');
  db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?)').run('b506', '{"pendingBackgroundTasks":[{"command":"pnpm test:e2e"}]}');
  db.close();
  return file;
}

const database = t3Fixture();

test('a finished builder counts as finished, and its unseen report is named', () => {
  const t3 = openT3(database);
  const found = t3.snapshot(t3.coordinator());
  assert.deepEqual(found.tasks.map(one => [one.thread, one.command]), [['b506', 'pnpm test:e2e']]);
  assert.deepEqual(found.reports.map(one => one.thread), ['b510']);
  assert.equal(found.lastFinish, Date.parse(at('06:14:00')));
  t3.close();
});

function deps(over: Partial<Deps> = {}) {
  let state = emptyState();
  const comments: string[] = [];
  return {
    comments,
    db: () => openT3(database),
    cards: async () => [card('JUL-513', { mark: `m${comments.length}` })],
    prs: async () => [],
    comment: async (id: string, why: string) => { comments.push(`${id}: ${why}`); },
    freeMemoryGb: async () => 3,
    readState: async () => state,
    writeState: async (next: State) => { state = next; },
    now: () => NOW,
    ...over,
  };
}

test('holds the coordinator once, and lets it end once the reason is saved on the card', async () => {
  const world = deps();
  assert.match((await atStop({}, 'now', world))!, /JUL-513/);
  assert.equal(await atStop({ stop_hook_active: true }, 'now', world), null);
  await saveReason('JUL-513', 'memory', world);
  assert.deepEqual(world.comments, ['JUL-513: memory']);
  assert.equal(await atStop({}, 'now', world), null);
  await assert.rejects(saveReason('JUL-999', 'x', world), /nothing is waiting/);
});

test("an older coordinator's builder is told once to report to the current one", async () => {
  const world = deps();
  assert.equal(await atStop({ background_tasks: [{}] }, 'b506', world), null);
  assert.match((await atStop({}, 'b506', world))!, /t3_thread_send to thread now/);
  assert.equal(await atStop({}, 'b506', world), null);
  assert.equal(await atStop({}, 'someone-else', world), null);
});

test('a broken check lets the turn end and reports it', async () => {
  const run = spawn(process.execPath, [join(import.meta.dirname, 'free-slot-hook.ts')], {
    env: { ...process.env, T3CODE_THREAD_ID: 'now', JULIA_FREE_SLOT_DB: join(folder, 'missing.sqlite'), JULIA_FREE_SLOT_TEST: '1', PATH: '' },
  });
  let out = '';
  let err = '';
  run.stdout.on('data', data => { out += data; });
  run.stderr.on('data', data => { err += data; });
  run.stdin.end('{}');
  const code = await new Promise(done => run.on('close', done));
  assert.equal(code, 0);
  assert.equal(out, '');
  assert.match(err, /free-slot: .*(unable|no such|open)/i);
  // With no 1Password on the PATH there are no keys, and the report says so instead of failing.
  assert.match(err, /reported the failure|could not report/);
});

test('reads a card and a pull request', () => {
  const read = cardFrom({
    identifier: 'JUL-507', title: 'Proof', sortOrder: 2, updatedAt: 'u', labels: { nodes: [] },
    inverseRelations: { nodes: [{ type: 'blocks', issue: { identifier: 'JUL-1', state: { type: 'started' } } }, { type: 'related', issue: { identifier: 'JUL-2', state: { type: 'started' } } }] },
    attachments: { nodes: [{ url: 'https://github.com/a/b/pull/816', metadata: { status: 'merged' } }] },
  });
  assert.deepEqual([read.waitsFor, read.openPr, read.mergedPr], [['JUL-1'], false, true]);
  const view = { number: 1, title: 'x', headRefName: 'b', headRefOid: 'a'.repeat(40), isDraft: false, mergeable: 'MERGEABLE', author: {}, comments: [], statusCheckRollup: [] };
  assert.equal(prJob(view)?.job, 'review');
  assert.equal(prJob({ ...view, statusCheckRollup: [{ conclusion: 'FAILURE' }] })?.job, 'fix');
  assert.equal(prJob({ ...view, isDraft: true }), null);
  assert.equal(prJob({ ...view, title: 'throwaway (do not merge)' }), null);
});

test('installing takes out only the dead step gates, and adds the check once', () => {
  const run = (command: string) => ({ type: 'command', command });
  const before = { model: 'm', hooks: {
    PreToolUse: [{ matcher: '*', hooks: [run('node /h/scripts/step-gates/hook.mjs')] }, { matcher: '*', hooks: [run('node gate.mjs')] }],
    Stop: [{ hooks: [run('node /h/scripts/step-gates/hook.mjs')] }],
  } };
  const command = "node '/h/scripts/free-slot-hook.ts' || true";
  const after = withHook(withHook(before, command), command);
  assert.deepEqual(after, { model: 'm', hooks: {
    PreToolUse: [{ matcher: '*', hooks: [run('node gate.mjs')] }],
    Stop: [{ hooks: [{ type: 'command', command, timeout: 120 }] }],
  } });
  assert.equal(withHook(before, null).hooks?.Stop, undefined);
});
