import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { householdEmulator, STRANGER, type Person } from '../../../lib/household-emulator.ts';

// The route reads the emulators' address as it loads, so they start first.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { POST } = await import('./route.ts');
const { handleRecipeReading, loggedEvent } = await import('../../../lib/recipe-reading/handle-request.ts');
// The emulator must be stopped even when a test fails.
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedInAs({ uid, email }: Person) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}
const ask = (headers = {}) => POST(new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: '{"ingredients":"1 egg","steps":"Fry."}', headers }));

function setEnv(t: TestContext, values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

test('only a member of the household may have a recipe read', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: undefined, VERCEL_ENV: undefined });
  assert.equal((await ask()).status, 401);
  assert.equal((await ask({ authorization: `Bearer ${signedInAs(STRANGER)}` })).status, 403);
});

test('without the AI key the answer says so in plain words', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: '1', VERCEL: undefined, VERCEL_ENV: undefined, GEMINI_API_KEY: undefined, JULIA_AI_READ_FAKE: undefined });
  const response = await ask().catch(error => error);
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /GEMINI_API_KEY is missing/);
});

test('a preview, which asks nobody to sign in, never uses the key', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: '1', VERCEL: undefined, VERCEL_ENV: 'preview', GEMINI_API_KEY: 'not-a-real-key', JULIA_AI_READ_FAKE: undefined });
  const response = await ask();
  assert.equal(response.status, 403);
  assert.match((await response.json()).message, /only on the live site/);
});

test('every refusal is logged with its status, the ones with no event of their own too', async () => {
  const logged = async (env: Record<string, string>, body = '{"ingredients":"1 egg","steps":"Fry."}') =>
    loggedEvent(await handleRecipeReading(new Request('http://julia.example/api/recipe-reading', { method: 'POST', body }), { env }));
  const preview = { JULIA_PREVIEW_DEMO: '1', VERCEL_ENV: 'preview' };
  assert.deepEqual(await logged(preview), { action: 'refused', outcome: 'failed', status: 503 });
  assert.deepEqual(await logged({ ...preview, GEMINI_API_KEY: 'not-a-real-key' }), { action: 'refused', outcome: 'turned-away', status: 403 });
  assert.deepEqual(await logged({}), { action: 'refused', outcome: 'turned-away', status: 401 });
  assert.deepEqual(await logged({ ...preview, JULIA_AI_READ_FAKE: '1' }, '{}'), { action: 'refused', outcome: 'turned-away', status: 400 });
});
