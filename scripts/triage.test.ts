// What `pnpm triage` hands to a builder. The data is written by hand and nothing here touches a
// network: the run against the real services is the command itself.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { Issue, Row } from './observe-plan.ts';
import {
  axiomWork, newOrReturned, parseArgs, plan, regressedAt, sentryErrors, sentryWork, weeklyNote,
  windowSeconds, type State,
} from './triage-plan.ts';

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
  ['sign-in turned away', row('julia-next.recipes', 'turned-away', 5, 'sign-in')],
  ['failure already in Sentry', row('julia-next.recipes', 'failed', 5, 'save')],
  ['reader fault already in Sentry', row('julia-next.recipe-import', 'failed')],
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

test('an issue is handed out once, and again only when it has come back since', () => {
  const broken = issue('1', 'TypeError');
  const { state } = plan(empty, [sentryWork(broken)], [], at(2), 3);
  assert.equal(newOrReturned(state, broken, undefined), false);
  const regression = (date: string) => regressedAt([{ type: 'set_regression', dateCreated: date }, { type: 'first_seen', dateCreated: at(9) }]);
  assert.equal(newOrReturned(state, broken, regression(at(1))), false);
  assert.equal(newOrReturned(state, broken, regression(at(3))), true);
});

test('a failing group is handed out once, and again after it has stopped and started', () => {
  const failing = axiomWork([row('julia-next.recipe-reading', 'broken')]);
  const first = plan(empty, [], failing, at(1), 3);
  const still = plan(first.state, [], failing, at(2), 3);
  const stopped = plan(still.state, [], [], at(3), 3);
  const back = plan(stopped.state, [], failing, at(4), 3);
  assert.deepEqual([first, still, stopped, back].map(step => step.work.length), [1, 0, 0, 1]);
});

test('no more than the limit is handed out; the rest waits and is not remembered', () => {
  const four = ['1', '2', '3', '4'].map(id => sentryWork(issue(id, 'E')));
  const planned = plan(empty, four, [], at(1), 3);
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
  ], Date.parse(at(5)));
  assert.equal(note, 'Julia, week to 2026-02-05\n\nErrors that came up:\n- Saving broke (2026-02-03)\n\nFixes merged:\n- save again (#9)');
});
