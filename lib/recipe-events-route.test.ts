import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';

import { startEmulators } from './firebase-emulators.ts';

// The module reads the emulators' address as it loads, so they start first.
const emulators = await startEmulators();
Object.assign(process.env, emulators.env);
// A developer's own keys must not turn a test run into real reports.
delete process.env.AXIOM_TOKEN;
delete process.env.NEXT_PUBLIC_SENTRY_DSN;
const route = new URL('../app/api/recipe-events/route.ts', import.meta.url).href;
const { POST } = await import(route);
after(() => emulators.stop());

/** An ID token the Auth emulator issues for a new account. */
async function issuedToken(): Promise<string> {
  const response = await fetch(`http://${emulators.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'reporter@household.test', password: 'household', returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).idToken;
}

const report = (authorization?: string, body = '{"action":"save","outcome":"ok"}') => POST(new Request('http://julia.example/api/recipe-events', {
  method: 'POST', headers: authorization ? { authorization } : {}, body,
}));

test('a report is taken only from a signed-in browser, and only with allowed fields', async t => {
  const token = await issuedToken();
  const logged = t.mock.method(console, 'info', () => {});
  assert.equal((await report()).status, 401);
  assert.equal((await report('Bearer garbage')).status, 401);
  assert.equal((await report(`Bearer ${token}`, 'not json')).status, 400);
  assert.equal((await report(`Bearer ${token}`, '{"action":"cook","outcome":"ok"}')).status, 400);
  assert.equal(logged.mock.callCount(), 0);
  assert.equal((await report(`Bearer ${token}`)).status, 204);
  assert.deepEqual(logged.mock.calls.map(call => JSON.parse(String(call.arguments[0]))), [
    { event: 'julia-next.recipe-event', action: 'save', outcome: 'ok', axiom: 'unconfigured' },
  ]);
});

// Vercel's runtime cannot require() an ES module, which some server packages still try.
test('the route loads where require() of an ES module is not allowed', () => {
  const loaded = spawnSync(process.execPath, ['--no-experimental-require-module', '--input-type=module', '--eval', `await import(${JSON.stringify(route)})`], { encoding: 'utf8' });
  assert.equal(loaded.status, 0, loaded.stderr);
});
