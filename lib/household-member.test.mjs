import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

import { EMULATOR_PROJECT_ID } from '../scripts/firebase-emulators.mjs';
import { householdEmulator, KATINA, STRANGER } from './household-emulator.mjs';

process.env.NEXT_PUBLIC_FIREBASE_EMULATOR = '1';
const { householdMemberStatus } = await import('./household-member.js');

let household;
before(async () => { household = await householdEmulator(); });
after(() => household?.stop());

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedInAs({ uid, email }, { verified = true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${EMULATOR_PROJECT_ID}`, aud: EMULATOR_PROJECT_ID, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: verified, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}
const ask = authorization => householdMemberStatus(new Request('http://julia.example/', { headers: authorization ? { authorization } : {} }));

test('only a member of the household may have a page read for them', async () => {
  assert.equal(await ask(`Bearer ${signedInAs(KATINA)}`), 200);
  assert.equal(await ask(`Bearer ${signedInAs(STRANGER)}`), 403);
  assert.equal(await ask(`Bearer ${signedInAs(KATINA, { verified: false })}`), 403);
  assert.equal(await ask(), 401);
  assert.equal(await ask('Basic abc'), 401);
});
