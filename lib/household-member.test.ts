import { after, test } from 'node:test';
import assert from 'node:assert/strict';

import { householdEmulator, KATINA, STRANGER, type Person } from './household-emulator.ts';

// The module reads the emulators' address as it loads, so they start first.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { householdMemberStatus } = await import('./household-member.ts');
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedInAs({ uid, email }: Person, { verified = true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: verified, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}
const ask = (authorization?: string) => householdMemberStatus(new Request('http://julia.example/', { headers: authorization ? { authorization } : {} }));

test('only a member of the household may have a page read for them', async () => {
  assert.equal(await ask(`Bearer ${signedInAs(KATINA)}`), 200);
  assert.equal(await ask(`Bearer ${signedInAs(STRANGER)}`), 403);
  assert.equal(await ask(`Bearer ${signedInAs(KATINA, { verified: false })}`), 403);
  assert.equal(await ask(), 401);
  assert.equal(await ask('Basic abc'), 401);
});
