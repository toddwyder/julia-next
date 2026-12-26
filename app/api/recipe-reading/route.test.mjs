import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

import { EMULATOR_PROJECT_ID } from '../../../scripts/firebase-emulators.mjs';
import { householdEmulator, STRANGER } from '../../../lib/household-emulator.mjs';

process.env.NEXT_PUBLIC_FIREBASE_EMULATOR = '1';
const { POST } = await import('./route.js');

let household;
before(async () => { household = await householdEmulator(); });
// The emulator must be stopped even when a test fails.
after(() => household?.stop());

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedInAs({ uid, email }) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${EMULATOR_PROJECT_ID}`, aud: EMULATOR_PROJECT_ID, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}
const ask = (headers = {}) => POST(new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: '{"ingredients":"1 egg","steps":"Fry."}', headers }));

function setEnv(t, values) {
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
