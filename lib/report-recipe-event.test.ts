// A report the server did not get is kept in the browser and sent again. The browser's store
// and its way of sending are handed in as plain values.
import assert from 'node:assert/strict';
import test from 'node:test';

import { errorCode, reportRecipeEvent, sendHeldReports, type Browser } from './report-recipe-event.ts';

const user = { getIdToken: async () => 'token' };
const offline = { action: 'import', outcome: 'turned-away', code: 'offline' } as const;

/** A browser whose sends end as `answers` says, one each: a status, or null for no connection. */
function browser(...answers: (number | null)[]) {
  const kept = new Map<string, string>();
  const sent: unknown[] = [];
  const value: Browser = {
    store: () => ({ getItem: key => kept.get(key) ?? null, setItem: (key, text) => void kept.set(key, text) }),
    post: async (_url, init) => {
      const status = answers.shift() ?? null;
      if (status === null) throw new TypeError('Failed to fetch');
      sent.push(JSON.parse(String(init.body)));
      return { ok: status < 300, status };
    },
  };
  return { value, sent, waiting: () => (JSON.parse(kept.get('julia.unsent-reports.v1') ?? '[]') as { event: unknown }[]).map(one => one.event) };
}

test('a report that could not be sent waits, and goes the next time', async () => {
  const at = browser(null, 204);
  await reportRecipeEvent(user, offline, at.value);
  assert.deepEqual(at.waiting(), [offline]);
  // What a reload or the connection returning does.
  await sendHeldReports(user, at.value);
  assert.deepEqual(at.sent, [offline]);
  assert.deepEqual(at.waiting(), []);
});

test('a server fault or a stale sign-in keeps the report, and one the server will never take is let go', async () => {
  for (const status of [500, 503, 401]) {
    const at = browser(status);
    await reportRecipeEvent(user, offline, at.value);
    assert.deepEqual(at.waiting(), [offline], String(status));
  }
  const at = browser(400);
  await reportRecipeEvent(user, offline, at.value);
  assert.deepEqual(at.waiting(), []);
});

test('a browser that keeps nothing still sends the report', async () => {
  const at = browser(204);
  at.value.store = () => { throw new Error('storage is off'); };
  await reportRecipeEvent(user, offline, at.value);
  assert.deepEqual(at.sent, [offline]);
});

test('a failure is named by its code, or by its name where the code is no word', () => {
  assert.equal(errorCode({ code: 'permission-denied', name: 'FirebaseError' }), 'permission-denied');
  assert.equal(errorCode(new DOMException('refused', 'QuotaExceededError')), 'quotaexceedederror');
  for (const thrown of [null, undefined, 'refused', {}, { name: 'a name with free text' }]) assert.equal(errorCode(thrown), 'unknown');
});
