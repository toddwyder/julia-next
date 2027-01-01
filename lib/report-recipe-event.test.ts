import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorCode, reportRecipeEvent, reportSignInFailure, reportUncaught, sendHeldReports } from './report-recipe-event.ts';

test('a failure is named by its code, or by its name where the code is no word', () => {
  assert.equal(errorCode({ code: 'permission-denied', name: 'FirebaseError' }), 'permission-denied');
  assert.equal(errorCode(new DOMException('refused', 'QuotaExceededError')), 'quotaexceedederror');
  for (const thrown of [null, undefined, 'refused', {}, { name: 'a name with free text' }]) assert.equal(errorCode(thrown), 'unknown');
});

// Node has no window and no network switch, so the two things the sender reads are set here.
test('a report made with no connection is held, and sent once when it comes back', async t => {
  const browser = new EventTarget();
  const connection = { onLine: false };
  const before = [Object.getOwnPropertyDescriptor(globalThis, 'window'), Object.getOwnPropertyDescriptor(globalThis, 'navigator')];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: connection });
  t.after(() => ['window', 'navigator'].forEach((name, index) => {
    if (before[index]) Object.defineProperty(globalThis, name, before[index]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  let asked = 0;
  // The token is the first thing a send asks for, so counting it counts sends without sending.
  const user = { getIdToken: () => { asked += 1; return new Promise<string>(() => {}); } };

  reportRecipeEvent(user, { action: 'import', outcome: 'turned-away', code: 'offline' });
  assert.equal(asked, 0);

  connection.onLine = true;
  browser.dispatchEvent(new Event('online'));
  browser.dispatchEvent(new Event('online'));
  assert.equal(asked, 1);
});

test('a reporter that cannot make an id, or keep or send a report, still throws nothing', t => {
  const before = [Object.getOwnPropertyDescriptor(globalThis, 'window'), Object.getOwnPropertyDescriptor(globalThis, 'navigator')];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
  t.after(() => ['window', 'navigator'].forEach((name, index) => {
    if (before[index]) Object.defineProperty(globalThis, name, before[index]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  // A page served without HTTPS has no `crypto.randomUUID`.
  t.mock.method(crypto, 'randomUUID', () => { throw new TypeError('crypto.randomUUID is not a function'); });
  let asked = 0;
  reportRecipeEvent({ getIdToken: () => { asked += 1; return new Promise<string>(() => {}); } }, { action: 'reading', outcome: 'failed' });
  assert.equal(asked, 1);
  assert.doesNotThrow(() => reportRecipeEvent({ getIdToken: () => { throw new Error('signed out'); } }, { action: 'reading', outcome: 'failed' }));
});

/** A window with storage, a connection, and a server that takes every report. */
function browserThatSends(t: import('node:test').TestContext) {
  const stored = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) },
  });
  const before = [Object.getOwnPropertyDescriptor(globalThis, 'window'), Object.getOwnPropertyDescriptor(globalThis, 'navigator')];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
  t.after(() => ['window', 'navigator'].forEach((name, index) => {
    if (before[index]) Object.defineProperty(globalThis, name, before[index]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  const bodies: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, request: RequestInit) => {
    bodies.push(request.body as string);
    return new Response(null, { status: 204 });
  });
  const user = { getIdToken: async () => 'token' };
  const sent = async () => {
    await new Promise(resolve => setImmediate(resolve));
    return bodies.map(body => JSON.parse(body));
  };
  return { browser, user, sent };
}

test('a failed sign-in waits on the device for the next one, and a window the person closed is none', async t => {
  const { user, sent } = browserThatSends(t);
  reportSignInFailure({ code: 'auth/popup-closed-by-user' });
  reportSignInFailure({ code: 'auth/cancelled-popup-request' });
  reportSignInFailure({ code: 'auth/popup-blocked' });
  assert.deepEqual(await sent(), []);

  sendHeldReports(user);
  assert.deepEqual(await sent(), [{ action: 'sign-in', outcome: 'failed', code: 'auth/popup-blocked' }]);
});

test('what nothing caught is told by its kind, never its words, and each kind once', async t => {
  const { browser, user, sent } = browserThatSends(t);
  const stop = reportUncaught(user);
  const raise = (type: string, fields: object) => browser.dispatchEvent(Object.assign(new Event(type), fields));
  raise('error', { error: new TypeError('words of a recipe') });
  raise('error', { error: new TypeError('other words') });
  raise('unhandledrejection', { reason: { code: 'unavailable', message: 'an email address' } });
  stop();
  raise('error', { error: new RangeError() });
  assert.deepEqual(await sent(), [
    { action: 'screen', outcome: 'failed', code: 'typeerror' },
    { action: 'screen', outcome: 'failed', code: 'unavailable' },
  ]);
});
