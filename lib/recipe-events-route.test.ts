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

const report = (authorization?: string, body = '{"action":"save","outcome":"ok"}', run?: string) => POST(new Request('http://julia.example/api/recipe-events', {
  method: 'POST', headers: { ...(authorization ? { authorization } : {}), ...(run ? { 'x-julia-run': run } : {}) }, body,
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

test('the route knows the test household’s reports and marks them', async t => {
  const token = await issuedToken(TEST_EMAIL);
  const logged = t.mock.method(console, 'info', () => {});
  assert.equal((await report(`Bearer ${token}`, '{"action":"smoke","outcome":"failed","code":"cook"}', 'smoke-abc-1')).status, 204);
  const line = JSON.parse(String(logged.mock.calls[0].arguments[0]));
  assert.deepEqual([line.test, line.run, line.action], ['yes', 'smoke-abc-1', 'smoke']);
  // Only the test household names a run.
  assert.equal((await report(`Bearer ${await issuedToken('cook@household.test')}`, undefined, 'smoke-abc-2')).status, 204);
  assert.equal(JSON.parse(String(logged.mock.calls[1].arguments[0])).run, undefined);
});

test('a failure that could not be delivered is answered so the browser keeps the report and sends it again', async t => {
  const token = await issuedToken('second@household.test');
  const logged = t.mock.method(console, 'info', () => {});
  // Nothing listens on this port, so the report cannot be delivered and nothing leaves this machine.
  // Only production sends to Sentry.
  process.env.NEXT_PUBLIC_SENTRY_DSN = 'http://key@127.0.0.1:9/1';
  process.env.VERCEL_ENV = 'production';
  t.after(() => { delete process.env.NEXT_PUBLIC_SENTRY_DSN; delete process.env.VERCEL_ENV; });
  for (const attempt of [1, 2]) {
    assert.equal((await report(`Bearer ${token}`, '{"action":"shopping-add","outcome":"failed","code":"not-applied"}')).status, 502, `attempt ${attempt}`);
  }
  const [line] = logged.mock.calls[0].arguments;
  assert.equal(JSON.parse(String(line)).sentry, 'failed');
});

// Vercel's runtime cannot require() an ES module, which some server packages still try.
test('the route loads where require() of an ES module is not allowed', () => {
  const loaded = spawnSync(process.execPath, ['--no-experimental-require-module', '--input-type=module', '--eval', `await import(${JSON.stringify(route)})`], { encoding: 'utf8' });
  assert.equal(loaded.status, 0, loaded.stderr);
});
