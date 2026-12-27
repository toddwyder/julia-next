// What `pnpm triage` hands to a builder. The data is written by hand and nothing here touches a
// network: the run against the real services is the command itself.
import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { rows, type Issue, type Row } from './observe-plan.ts';
import {
  axiomWork, newOrReturned, parseArgs, plan, regressedAt, sentryErrors, sentryWork, weeklyNote,
  windowSeconds, type State,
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
  ['reading that could not be counted', row('julia-next.recipe-reading', 'uncounted', 5, 'count')],
  ['sign-in turned away', row('julia-next.recipes', 'turned-away', 5, 'sign-in')],
];

for (const [kind, handled] of HANDLED_KINDS) {
  test(`not handed out: ${kind}`, () => assert.deepEqual(axiomWork([handled]), []));
}

test('a failure that is not on the list is handed out', () => {
  assert.deepEqual(keys(axiomWork([row('julia-next.recipe-reading', 'broken'), row('julia-next.new-thing', 'exploded')])),
    ['axiom:julia-next.recipe-reading', 'axiom:julia-next.new-thing']);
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
const on = (day: number) => ({ started: at(day), read: at(day) });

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
  const still = plan(first.state, [], failing, on(2), 3);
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

test('the weekly note says what came up and what was fixed in the last seven days', () => {
  const state: State = { handed: [
    { key: 'sentry:0', title: 'Old', at: '2026-01-01T00:00:00Z' },
    { key: 'sentry:1', title: 'Saving broke', at: at(3) },
  ] };
  const note = weeklyNote(state, [
    { number: 9, title: 'fix(recipes): save again', mergedAt: at(4) },
    { number: 10, title: 'feat: a button', mergedAt: at(4) },
    { number: 762, title: 'Cooking amounts: read tick-box lines and "juice of 1 lemon"', mergedAt: at(4) },
  ], Date.parse(at(5)));
  assert.equal(note, 'Julia, week to 2026-02-05\n\nErrors that came up:\n- Saving broke (2026-02-03)\n\nMerged this week:\n- save again (#9)\n- a button (#10)\n- Cooking amounts: read tick-box lines and "juice of 1 lemon" (#762)');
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
  const { state } = plan(empty, [sentryWork(broken)], [], { started: at(2), read: at(2) }, 3);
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
