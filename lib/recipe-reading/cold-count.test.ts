import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { householdEmulator, TODD } from '../household-emulator.ts';

// Its own file, so its emulators are fresh: the first count is the slow one.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { countRead } = await import('./daily-cap.ts');
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

test("the first reading counted against fresh emulators is counted within the app's time for it", async () => {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: TODD.uid, user_id: TODD.uid, iat: now, auth_time: now, exp: now + 3600, email: TODD.email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  const authorization = `Bearer ${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
  const taken = await countRead(new Request('http://julia.example/', { method: 'POST', headers: { authorization } }), 100, Date.now());
  assert.equal(taken, 'counted');
});
