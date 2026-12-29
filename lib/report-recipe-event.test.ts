import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorCode, reportRecipeEvent } from './report-recipe-event.ts';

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
