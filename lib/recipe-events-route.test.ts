import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';

import { startEmulators } from './firebase-emulators.ts';
import { TEST_EMAIL } from './test-household.ts';

// The module reads the emulators' address as it loads, so they start first.
const emulators = await startEmulators();
Object.assign(process.env, emulators.env);
// A developer's own keys must not turn a test run into real reports.
delete process.env.AXIOM_TOKEN;
delete process.env.NEXT_PUBLIC_SENTRY_DSN;
const route = new URL('../app/api/recipe-events/route.ts', import.meta.url).href;
const { POST } = await import(route);
after(() => emulators.stop());

/** An ID token the Auth emulator issues for a new account, its address verified or not. */
async function issuedToken(email = 'reporter@household.test', verified = true): Promise<string> {
  const first = await account('signUp', { email });
  if (!verified) return first.idToken;
  const marked = await fetch(`http://${emulators.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/projects/${emulators.env.NEXT_PUBLIC_EMULATOR_PROJECT_ID}/accounts:update`, {
    method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ localId: first.localId, emailVerified: true }),
  });
  assert.equal(marked.status, 200);
  return (await account('signInWithPassword', { email })).idToken;
}

async function account(action: string, { email }: { email: string }): Promise<{ idToken: string; localId: string }> {
  const response = await fetch(`http://${emulators.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'household', returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return response.json();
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

test('an address nobody verified, as a self-made password account has, cannot report', async () => {
  const token = await issuedToken('stranger@elsewhere.test', false);
  assert.equal((await report(`Bearer ${token}`)).status, 401);
});

test('the test household’s failure is tagged a test and never sent to Sentry', async t => {
  const token = await issuedToken(TEST_EMAIL);
  const sent: any[] = [];
  const real = fetch;
  Object.assign(process.env, { AXIOM_TOKEN: 't', AXIOM_DATASET: 'd', NEXT_PUBLIC_SENTRY_DSN: 'https://k@sentry.invalid/1', VERCEL_ENV: 'production' });
  t.after(() => { for (const name of ['AXIOM_TOKEN', 'AXIOM_DATASET', 'NEXT_PUBLIC_SENTRY_DSN', 'VERCEL_ENV']) delete process.env[name]; });
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    if (!String(url).startsWith('https://api.axiom.co')) return real(url, init);
    sent.push(JSON.parse(init.body as string)[0]);
    return Promise.resolve(Response.json({ ingested: 1, failed: 0 }));
  });
  const logged = t.mock.method(console, 'info', () => {});
  assert.equal((await report(`Bearer ${token}`, '{"action":"import","outcome":"failed","code":"unavailable"}')).status, 204);
  assert.equal(sent[0].test, 'yes');
  assert.deepEqual(JSON.parse(String(logged.mock.calls[0].arguments[0])), { event: 'julia-next.recipe-event', action: 'import', outcome: 'failed', code: 'unavailable', axiom: 'sent' });
});

// Vercel's runtime cannot require() an ES module, which some server packages still try.
test('the route loads where require() of an ES module is not allowed', () => {
  const loaded = spawnSync(process.execPath, ['--no-experimental-require-module', '--input-type=module', '--eval', `await import(${JSON.stringify(route)})`], { encoding: 'utf8' });
  assert.equal(loaded.status, 0, loaded.stderr);
});
