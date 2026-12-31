// What `pnpm triage` hands to a builder. The data is written by hand and nothing here touches a
// network: the run against the real services is the command itself.
import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { rows, type Issue, type Row } from './observe-plan.ts';
import {
  axiomWork, handledCounts, sinceFixes, newOrReturned, parseArgs, plan, regressedAt, sentryErrors, sentryWork, settle,
  weeklyNote, windowSeconds, type Pull, type State,
} from './triage-plan.ts';
import { handOut, readState } from './triage-state.ts';

const issue = (id: string, title: string, level = 'error'): Issue =>
  ({ id, level, title, count: '1', firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-02T00:00:00Z', culprit: '' });
const row = (event: string, outcome: string, n = 5, action = ''): Row => ({ event, outcome, n, action });
const keys = (items: { key: string }[]) => items.map(item => item.key);

const HANDLED_KINDS: [string, Row][] = [
  ['blocked recipe site', row('julia-next.recipe-import', 'blocked')],
  ['slow recipe site', row('julia-next.recipe-import', 'timeout')],
  ['unreachable recipe site', row('julia-next.recipe-import', 'unreachable')],
  ['address with no page', row('julia-next.recipe-import', 'not-found')],
  ['address that is not a page', row('julia-next.recipe-import', 'not-a-page')],
  ['page without a recipe', row('julia-next.recipe-import', 'no-recipe')],
  ['refused address', row('julia-next.recipe-import', 'bad-address')],
  ['AI timeout', row('julia-next.recipe-reading', 'timeout')],
  ['AI busy', row('julia-next.recipe-reading', 'busy')],
  ['reading given up', row('julia-next.recipe-reading', 'cancelled')],
  ['daily reading limit reached', row('julia-next.recipe-reading', 'daily-limit')],
  ['reading refused', row('julia-next.recipe-reading', 'turned-away', 5, 'refused')],
  ['reading that could not be counted', row('julia-next.recipe-reading', 'uncounted', 5, 'count')],
  ['sign-in turned away', row('julia-next.recipes', 'turned-away', 5, 'sign-in')],
  ['browser button turned away', row('julia-next.recipes', 'turned-away', 5, 'clip')],
  ['share turned away', row('julia-next.recipes', 'turned-away', 5, 'share')],
];

for (const [kind, handled] of HANDLED_KINDS) {
  test(`not handed out: ${kind}`, () => assert.deepEqual(axiomWork([handled]), []));
}

test('voice adding is handed to nobody only before the first sign-in', () => {
  const keep = (code: string): Row => ({ event: 'julia-next.recipes', action: 'keep-sync', outcome: 'failed', code, n: 5 });
  assert.deepEqual(axiomWork([keep('never-signed-in')]), []);
  for (const code of ['not-signed-in', 'stale', 'rejected', 'failed', 'needs-person', 'list-not-found']) {
    assert.deepEqual(keys(axiomWork([keep('never-signed-in'), keep(code)])), ['axiom:julia-next.recipes keep-sync'], code);
  }
  const titled = (code: string) => issue(code, `Error: julia-next: recipe keep-sync failed (${code})`);
  assert.deepEqual(sentryErrors(['never-signed-in', 'not-signed-in', 'stale', 'rejected'].map(titled)).map(found => found.id), ['not-signed-in', 'stale', 'rejected']);
});

test('a new kind of failure is listed although an older one is still open', () => {
  const older = issue('1', 'Error: julia-next: recipe wake-lock failed (notallowederror)');
  const { state } = plan(empty, [sentryWork(older)], [], on(2), 3);
  const newer = issue('2', 'Error: julia-next: recipe screen failed (typeerror)');
  const fresh = [older, newer].filter(found => newOrReturned(state, found, undefined)).map(found => sentryWork(found));
  assert.ok(keys(plan(state, fresh, [], on(3), 3, [sentryWork(older), sentryWork(newer)]).work).includes('sentry:2'));
});

test('a failure that is not on the list is handed out', () => {
  assert.deepEqual(keys(axiomWork([row('julia-next.recipe-reading', 'broken'), row('julia-next.new-thing', 'exploded')])),
    ['axiom:julia-next.recipe-reading', 'axiom:julia-next.new-thing']);
});

test('a job on this server is handed out at its first failure, until it succeeds again', () => {
  const event = (name: string, outcome: string, hours: number, more: Row = {}): Row => {
    const [source, action] = name.split(' ');
    return { event: `julia-next.${source}`, action, outcome, n: 1, at: `2026-12-31T${String(hours).padStart(2, '0')}:00:00.000Z`, ...more };
  };
  // The two that were missed, and the other jobs.
  for (const name of ['recipes clean-server', 'backup-copy copy', 'recipes free-slot', 'backup backup']) {
    const key = [`axiom:julia-next.${name}`];
    assert.deepEqual(keys(axiomWork([event(name, 'failed', 8)])), key, name);
    assert.deepEqual(keys(axiomWork([event(name, 'ok', 7), event(name, 'failed', 8)])), key, name);
    assert.deepEqual(axiomWork([event(name, 'failed', 8), event(name, 'ok', 9)]), [], name);
  }
  const keep = (outcome: string, hours: number, more: Row = { job: 'server' }) => event('recipes keep-sync', outcome, hours, more);
  const listed = ['axiom:julia-next.recipes keep-sync'];
  assert.deepEqual(keys(axiomWork([keep('failed', 8)])), listed);
  assert.deepEqual(axiomWork([keep('failed', 8), keep('ok', 9)]), []);
  // A browser's keep-sync keeps the old rule, and its success is not the job's.
  assert.deepEqual(axiomWork([keep('failed', 8, {})]), []);
  assert.deepEqual(keys(axiomWork([keep('failed', 8), keep('ok', 9, {})])), listed);
  assert.deepEqual(axiomWork([keep('failed', 8, { job: 'server', code: 'never-signed-in' })]), []);
  // What a browser sent to Sentry under the same name does not stand for the job's.
  const browsers = [{ title: 'Error: julia-next: recipe keep-sync failed (stale)', dateCreated: '2026-12-31T08:00:00.000Z' }];
  assert.deepEqual(keys(axiomWork([keep('failed', 8, { job: 'server', code: 'stale' })], browsers, '2026-12-31T00:00:00.000Z')), listed);
});

test('one failure among successes is not abnormal; three, or half of the attempts, are', () => {
  const reading = (failed: number, ok: number) =>
    axiomWork([row('julia-next.recipe-reading', 'refused', failed), row('julia-next.recipe-reading', 'ok', ok)]).length;
  assert.deepEqual([reading(1, 0), reading(2, 8), reading(2, 2), reading(3, 100)], [0, 0, 1, 1]);
});

test('only errors are taken from Sentry, and not the proof error thrown on purpose', () => {
  const found = sentryErrors([
    issue('1', 'TypeError: x is undefined'), issue('2', 'n', 'info'),
    issue('3', 'Error: julia-next: controlled application error proof'),
  ]);
  assert.deepEqual(found.map(i => i.id), ['1']);
});

const empty: State = { handed: [] };
const at = (day: number) => `2026-02-0${day}T00:00:00.000Z`;
/** A run that started and finished its reading on that day. */
const on = (day: number) => ({ started: at(day), read: at(day), from: at(day) });

test('an issue is handed out once, and again only when it has come back since', () => {
  const broken = issue('1', 'TypeError');
  const { state } = plan(empty, [sentryWork(broken)], [], on(2), 3);
  assert.equal(newOrReturned(state, broken, undefined), false);
  const regression = (date: string) => regressedAt([{ type: 'set_regression', dateCreated: date }, { type: 'first_seen', dateCreated: at(9) }]);
  assert.equal(newOrReturned(state, broken, regression(at(1))), false);
  assert.equal(newOrReturned(state, broken, regression(at(3))), true);
});

test('a failing group is handed out once, and again after it has stopped and started', () => {
  const failing = axiomWork([row('julia-next.recipe-reading', 'broken')]);
  const first = plan(empty, [], failing, on(1), 3);
  const still = plan(first.state, [], failing, on(1), 3);
  const stopped = plan(still.state, [], [], on(3), 3);
  const back = plan(stopped.state, [], failing, on(4), 3);
  assert.deepEqual([first, still, stopped, back].map(step => step.work.length), [1, 0, 0, 1]);
});

test('no more than the limit is handed out; the rest waits and is not remembered', () => {
  const four = ['1', '2', '3', '4'].map(id => sentryWork(issue(id, 'E')));
  const planned = plan(empty, four, [], on(1), 3);
  assert.deepEqual([keys(planned.work), keys(planned.waiting)], [['sentry:1', 'sentry:2', 'sentry:3'], ['sentry:4']]);
  assert.deepEqual(keys(planned.state.handed), keys(planned.work));
});

test('arguments, and a window that reaches back to the last run', () => {
  assert.deepEqual(parseArgs(['--', '--no-state', '--limit', '1']), { noState: true, weekly: false, limit: 1 });
  assert.throws(() => parseArgs(['--limit', '4']), /usage/);
  const now = Date.parse(at(5));
  assert.deepEqual([windowSeconds(empty, now), windowSeconds({ lastRun: at(2), handed: [] }, now)], [86400, 3 * 86400]);
});

/** Hours after the start of 1 February. */
const hour = (hours: number) => new Date(Date.parse(at(1)) + hours * 3600_000).toISOString();
const run = (hours: number) => ({ started: hour(hours), read: hour(hours), from: hour(hours - 24) });
const seen = (lastSeen: string) => sentryWork({ ...issue('1', 'TypeError'), lastSeen });
const pull = (number: number, createdAt: string, state: string, mergedAt: string | null = null, body = 'Triage: sentry:1'): Pull =>
  ({ number, createdAt, state, mergedAt, body, isCrossRepository: false });
const first = () => plan(empty, [seen(hour(-1))], [], run(0), 3).state;

test('a fixed error is handed out again when new events arrive after the fix went live', () => {
  const fixed = settle(first(), [pull(5, hour(1), 'MERGED', hour(2))]);
  assert.equal(fixed.handed[0].fixedAt, hour(2));
  // Events while the fix was still deploying are not a return.
  assert.equal(newOrReturned(fixed, { ...issue('1', 'TypeError'), lastSeen: hour(2.2) }, undefined), false);
  const back = { ...issue('1', 'TypeError'), lastSeen: hour(5) };
  assert.equal(newOrReturned(fixed, back, undefined), true);
  const again = plan(fixed, [sentryWork(back)], [], run(24), 3);
  assert.equal(again.work[0].note, 'came back after it was fixed (#5)');
  const out = again.state.handed.at(-1)!;
  assert.deepEqual([out.kind, out.tries], ['regressed', 1]);
});

test('a hand-out from before fixes were recorded counts as handled a day later', () => {
  const old: State = { handed: [{ key: 'sentry:1', title: 'TypeError', at: hour(0) }] };
  const later = (hours: number) => newOrReturned(old, { ...issue('1', 'TypeError'), lastSeen: hour(hours) }, undefined);
  assert.deepEqual([later(5), later(30)], [false, true]);
  // And it is not retried: nobody knows whether it got a fix.
  assert.deepEqual(plan(old, [], [], run(100), 3, [seen(hour(-1))]).work, []);
});

test('a hand-out with no pull request is retried twice, then needs a human', () => {
  const open = [seen(hour(-1))];
  let state = first();
  assert.deepEqual(plan(state, [], [], run(10), 3, open).work, []);
  const notes: (string | undefined)[] = [];
  for (const hours of [24, 48]) {
    const step = plan(state, [], [], run(hours), 3, open);
    notes.push(...step.work.map(item => item.note));
    state = step.state;
  }
  assert.deepEqual(notes, ['needs a builder (retry 1)', 'needs a builder (retry 2)']);
  for (const hours of [72, 96]) {
    const step = plan(state, [], [], run(hours), 3, open);
    assert.deepEqual([step.work, keys(step.human), step.human[0].note], [[], ['sentry:1'], 'needs a human']);
    state = step.state;
  }
  assert.equal(state.handed.at(-1)!.humanAt, hour(72));
  // Closed or ignored in Sentry, or given a pull request, it is nobody's to chase.
  assert.deepEqual(plan(state, [], [], run(120), 3, []).human, []);
  assert.deepEqual(plan(settle(state, [pull(6, hour(100), 'OPEN')]), [], [], run(120), 3, open).human, []);
});

test('an open or merged pull request stops the retries; a closed one does not', () => {
  const retries = (pulls: Pull[]) => plan(settle(first(), pulls), [], [], run(30), 3, [seen(hour(-1))]).work.length;
  assert.equal(retries([pull(1, hour(1), 'OPEN')]), 0);
  assert.equal(retries([pull(1, hour(1), 'MERGED', hour(2))]), 0);
  assert.equal(retries([pull(1, hour(1), 'CLOSED')]), 1);
  // Not this hand-out's: older than it, from a fork, or for another error.
  assert.equal(retries([pull(1, hour(-5), 'OPEN')]), 1);
  assert.equal(retries([{ ...pull(1, hour(1), 'OPEN'), isCrossRepository: true }]), 1);
  assert.equal(retries([pull(1, hour(1), 'OPEN', null, 'Triage: sentry:11')]), 1);
  assert.equal(retries([pull(1, hour(1), 'OPEN', null, 'Why\r\nTriage: `sentry:1`\r\n')]), 0);
});

test('a retry that finds no free builder stays due and is not counted', () => {
  const open = [seen(hour(-1))];
  const full = plan(first(), [], [], run(24), 0, open);
  assert.deepEqual([keys(full.waiting), full.state.handed.length], [['sentry:1'], 1]);
  assert.equal(plan(full.state, [], [], run(48), 3, open).work[0].note, 'needs a builder (retry 1)');
});

test('a failing group is retried, and handed out again if it outlasts its fix', () => {
  const failing = axiomWork([row('julia-next.recipe-reading', 'broken')]);
  const out = plan(empty, [], failing, run(0), 3).state;
  assert.equal(plan(out, [], failing, run(24), 3).work[0].note, 'needs a builder (retry 1)');
  const fixed = settle(out, [pull(7, hour(1), 'MERGED', hour(2), 'Triage: axiom:julia-next.recipe-reading')]);
  // The failures read at hour 24 may be from before the fix; those read from hour 6 on are not.
  assert.deepEqual(plan(fixed, [], failing, run(24), 3).work, []);
  assert.equal(plan(fixed, [], failing, run(30), 3).work[0].note, 'came back after it was fixed (#7)');
});

const GROUP = 'axiom:julia-next.recipe-reading';
const broke = () => axiomWork([row('julia-next.recipe-reading', 'broken')]);
const groupPull = (state: string, mergedAt: string | null = null) => pull(7, hour(1), state, mergedAt, `Triage: ${GROUP}`);

test('failures after a merge are handed out though the daily window began before it', async () => {
  // Merged at hour 10, failing at noon; the run at hour 33 reads from hour 9.
  const fixed = settle(plan(empty, [], broke(), run(0), 3).state, [groupPull('MERGED', hour(10))]);
  const asked: string[] = [];
  const after = await sinceFixes(fixed, broke(), hour(9), hour(33), async from => { asked.push(from); return broke(); });
  assert.deepEqual(asked, [hour(10.5)]);
  const step = plan(fixed, [], after, { started: hour(33), read: hour(33), from: hour(9) }, 3);
  assert.equal(step.work[0].note, 'came back after it was fixed (#7)');
  // Nothing since the fix: the failures in the whole window were from before it.
  const quiet = await sinceFixes(fixed, broke(), hour(9), hour(33), async () => []);
  assert.deepEqual(plan(fixed, [], quiet, { started: hour(33), read: hour(33), from: hour(9) }, 3).work, []);
  // Still deploying: there is nothing to read yet.
  assert.deepEqual(await sinceFixes(fixed, broke(), hour(9), hour(10.2), async () => assert.fail('read')), []);
});

test('a group with an open pull request is not handed out again after a quiet day', () => {
  const open = [groupPull('OPEN')];
  const out = settle(plan(empty, [], broke(), run(0), 3).state, open);
  const quiet = plan(out, [], [], run(24), 3).state;
  const back = plan(settle(quiet, open), [], broke(), run(48), 3);
  assert.deepEqual([back.work, back.state.handed.length, back.state.handed[0].pr], [[], 1, 7]);
  // The same when the group was already quiet before the pull request was opened.
  const early = plan(plan(empty, [], broke(), run(0), 3).state, [], [], run(2), 3).state;
  assert.deepEqual(plan(settle(early, open), [], broke(), run(48), 3).work, []);
});

test('Sentry calling an error back does not beat the deploy time or an open pull request', () => {
  const back = (state: State, hours: number) =>
    newOrReturned(state, { ...issue('1', 'TypeError'), lastSeen: hour(hours) }, hour(hours));
  const fixed = settle(first(), [pull(5, hour(1), 'MERGED', hour(10))]);
  assert.deepEqual([back(fixed, 10.25), back(fixed, 11)], [false, true]);
  assert.equal(back(settle(first(), [pull(5, hour(1), 'OPEN')]), 30), false);
});

test('failures that do not count are counted by their reason', () => {
  assert.deepEqual(handledCounts([
    row('julia-next.recipe-import', 'timeout', 2), row('julia-next.recipe-reading', 'busy', 7),
    row('julia-next.recipe-reading', 'broken', 9), row('julia-next.recipe-reading', 'ok', 90),
  ]), [
    { reason: 'The AI said it is busy, after retries.', count: 7 },
    { reason: 'The recipe site took too long.', count: 2 },
  ]);
});

test('the weekly note says what was new, fixed, came back, is stuck and was handled', () => {
  const state: State = { handed: [
    { key: 'sentry:0', title: 'Old', at: '2026-01-01T00:00:00Z' },
    { key: 'sentry:1', title: 'Saving broke', at: at(2), kind: 'new', tries: 1, fixedAt: at(3), pr: 9 },
    { key: 'sentry:1', title: 'Saving broke', at: at(4), kind: 'regressed', tries: 1 },
    { key: 'sentry:2', title: 'Icons broke', at: at(3), kind: 'new', tries: 1 },
    { key: 'sentry:2', title: 'Icons broke', at: at(4), kind: 'retry', tries: 2 },
    { key: 'sentry:3', title: 'Cooking broke', at: at(4), kind: 'retry', tries: 3, humanAt: at(5) },
    { key: 'axiom:x', title: 'x keeps failing', at: at(2), kind: 'new', tries: 1, closedAt: at(3) },
  ] };
  const merged = [{ number: 9, mergedAt: at(3) }, { number: 2, mergedAt: '2026-01-01T00:00:00Z' }];
  const note = weeklyNote(state, merged, [{ reason: 'The recipe site took too long.', count: 2 }], Date.parse(at(5)));
  assert.equal(note, `Julia, week to 2026-02-05

New errors:
- Saving broke (2026-02-02)
- Icons broke (2026-02-03)
- x keeps failing (2026-02-02)

Fixed or stopped:
- Saving broke (#9)
- x keeps failing

Came back after a fix:
- Saving broke (2026-02-04)

Stuck:
- Icons broke: try 2 of 3
- Cooking broke: needs a human

Failures that are expected and need nothing:
- 2 x The recipe site took too long.

Changes merged this week: 1.`);
  assert.match(weeklyNote({ handed: [] }, [], undefined, Date.parse(at(5))), /need nothing:\n- Could not be counted/);
});

test('a secret that straddles the cut in a long title is not printed in part', () => {
  const known = 'known-secret-value';
  for (const secret of ['sntrys_abcdefghijklmnop', known]) {
    const { title } = sentryWork(issue('1', `${'x'.repeat(190)} ${secret}`), [known]);
    assert.doesNotMatch(title, /sntr|known/);
  }
});

test('two runs at once hand an issue out once', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'julia-triage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'state.json');
  const broken = issue('1', 'TypeError');
  const run = () => handOut(file, async state => {
    await new Promise(resolve => setTimeout(resolve, 50));
    return plan(state, newOrReturned(state, broken, undefined) ? [sentryWork(broken)] : [], [], on(2), 3);
  });
  const both = await Promise.all([run(), run()]);
  assert.deepEqual(both.map(result => result.work.length).sort(), [0, 1]);
  assert.equal((await readState(file)).handed.length, 1);
});

test('a lock left by a run that died does not stop the next one', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'julia-triage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'state.json');
  await writeFile(`${file}.lock`, 'dead');
  await utimes(`${file}.lock`, new Date(0), new Date(0));
  await handOut(file, async () => ({ state: { handed: [] } }));
  assert.deepEqual(await readState(file), { handed: [] });
});

test('a regression that lands while the run is reading is not handed out again', () => {
  const landed = '2026-02-02T00:00:30.000Z';
  const broken = { ...issue('1', 'TypeError'), lastSeen: landed };
  const { state } = plan(empty, [sentryWork(broken)], [], on(2), 3);
  assert.equal(state.handed[0].at, landed);
  assert.equal(newOrReturned(state, broken, landed), false);
});

test('a failing group that had to wait is handed out after its failures have left the window', () => {
  const failing = axiomWork([row('julia-next.recipe-reading', 'broken')]);
  const full = plan(empty, [], failing, on(1), 0);
  const later = plan(full.state, [], [], on(3), 3);
  assert.deepEqual(keys(later.work), ['axiom:julia-next.recipe-reading']);
  assert.deepEqual(keys(plan(later.state, [], [], on(4), 3).work), []);
});

test('a failed save or import is left to Sentry only when Sentry really has it', () => {
  const save = { ...row('julia-next.recipes', 'failed', 5, 'save'), code: 'unavailable' };
  const read = row('julia-next.recipe-import', 'failed');
  const event = (title: string, route: string, dateCreated = at(2)) => ({ title, dateCreated, tags: [{ key: 'route', value: route }] });
  const reported = event('Error: julia-next: recipe save failed (unavailable)', '/api/recipe-events');
  const faulted = event('TypeError: boom', '/api/recipe-import');
  assert.deepEqual(axiomWork([save, read], [reported, faulted], at(1)), []);
  assert.deepEqual(keys(axiomWork([save, read], [], at(1))), ['axiom:julia-next.recipes save', 'axiom:julia-next.recipe-import']);
  // Another code, or only an event from before the window, is not this failure.
  assert.equal(axiomWork([{ ...save, code: 'permission-denied' }], [reported], at(1)).length, 1);
  assert.equal(axiomWork([save], [event(reported.title, '/api/recipe-events', at(1))], at(2)).length, 1);
});

test('a partial Axiom answer is not an answer', () => {
  assert.throws(() => rows({ status: { isPartial: true }, tables: [{ fields: [{ name: 'n' }], columns: [] }] }), /part/);
});
