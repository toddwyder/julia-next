import assert from 'node:assert/strict';
import test from 'node:test';

import { afterFirstAnswer, afterHearing, afterLook, afterRefusal, LONG_DROP_MS, type Drop, type LibraryState } from './live-library.ts';

const waiting: LibraryState<string> = { status: 'waiting' };
const ready = (...recipes: string[]): LibraryState<string> => ({ status: 'ready', recipes });
const server = (...recipes: string[]) => ({ recipes, fromServer: true });
const saved = (...recipes: string[]) => ({ recipes, fromServer: false });

test('a saved copy is not shown until the server, or a lost connection, has answered', () => {
  assert.deepEqual(afterHearing(waiting, saved('old soup')), waiting);
  assert.deepEqual(afterHearing(waiting, server('soup')), ready('soup'));
  assert.deepEqual(afterHearing(waiting, server()), ready());
  // The one-off answer is a saved copy only where there is no connection.
  assert.deepEqual(afterFirstAnswer(waiting, saved('soup')), ready('soup'));
});

test('an empty saved copy never means there are no recipes, and the server fills the screen later', () => {
  const offline = afterFirstAnswer(waiting, saved());
  assert.deepEqual(offline, { status: 'failed', code: 'unavailable' });
  assert.deepEqual(afterHearing(offline, saved()), offline);
  assert.deepEqual(afterHearing(offline, server('soup')), ready('soup'));
});

test('a list already shown follows what changes, with a connection or without one', () => {
  assert.deepEqual(afterHearing(ready('soup'), server('cake', 'soup')), ready('cake', 'soup'));
  assert.deepEqual(afterHearing(ready('soup'), saved('cake', 'soup')), ready('cake', 'soup'));
  assert.deepEqual(afterHearing(ready('soup'), server()), ready());
  assert.deepEqual(afterHearing(ready(), saved()), ready());
});

test('a refused list keeps what it showed, and is never an empty list', () => {
  assert.deepEqual(afterRefusal(ready('soup'), 'permission-denied'), { status: 'failed', code: 'permission-denied', recipes: ['soup'] });
  assert.deepEqual(afterRefusal(ready(), 'permission-denied'), { status: 'failed', code: 'permission-denied' });
  assert.deepEqual(afterRefusal(waiting, 'permission-denied'), { status: 'failed', code: 'permission-denied' });
});

/** The seconds told over these looks: each is [time, connection lost, page watched]. */
function told(...looks: [number, boolean, boolean][]) {
  let drop: Drop = { since: null, told: false };
  return looks.flatMap(([at, lost, watched]) => {
    const next = afterLook(drop, at, { lost, watched });
    drop = next.drop;
    return next.seconds === undefined ? [] : [next.seconds];
  });
}

test('a long drop on a page being looked at is told once, with how long it lasted', () => {
  const long = LONG_DROP_MS + 30_000;
  assert.deepEqual(told([0, true, true], [LONG_DROP_MS, true, true]), []);
  assert.deepEqual(told([0, true, true], [long, false, true], [long + 1, false, true]), [long / 1000]);
  // Looked away from mid-drop, then back: the same drop is not told twice.
  assert.deepEqual(told([0, true, true], [long, true, false], [long + 1, true, true], [long * 3, false, true]), [long / 1000]);
  // The next drop is its own.
  assert.deepEqual(told([0, true, true], [long, false, true], [long * 2, true, true], [long * 3, false, true]), [long / 1000, long / 1000]);
});

test('a short drop, a locked phone and no signal are not told', () => {
  const almost = LONG_DROP_MS - 1;
  assert.deepEqual(told([0, true, true], [almost, false, true]), []);
  assert.deepEqual(told([0, true, true], [almost, true, false], [almost * 10, true, true], [almost * 11, false, true]), []);
  assert.deepEqual(told([0, false, true], [LONG_DROP_MS * 10, false, true]), []);
});
