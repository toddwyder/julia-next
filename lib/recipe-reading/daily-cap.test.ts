import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { assertFails } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';

import { householdEmulator, STRANGER, TODD, type Person } from '../household-emulator.ts';

const household = await householdEmulator();
Object.assign(process.env, household.env);
const { countRead, readsPerDay } = await import('./daily-cap.ts');
const { handleRecipeReading } = await import('./handle-request.ts');
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function asking({ uid, email }: Person = TODD) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: '{"ingredients":"1 egg","steps":"Fry."}', headers: { authorization: `Bearer ${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.` } });
}
const stored = (day: string) => household.admin(async db => (await getDoc(doc(db, 'usage', `ai-reads-${day}`))).data()?.count);

test('the limit is 200 unless the server names a whole number', () => {
  assert.deepEqual([undefined, '', 'lots', '-1', '1.5'].map(value => readsPerDay({ AI_READS_PER_DAY: value })), [200, 200, 200, 200, 200]);
  assert.deepEqual(['0', ' 500 '].map(value => readsPerDay({ AI_READS_PER_DAY: value })), [0, 500]);
});

test('readings arriving at once never take more than the limit', async () => {
  await household.clear();
  const at = Date.parse('2026-03-01T20:00:00Z');
  const taken = await Promise.all(Array.from({ length: 6 }, () => countRead(asking(), 2, at)));
  assert.deepEqual(taken.filter(result => result === 'counted').length, 2, taken.join());
  assert.deepEqual(taken.filter(result => result === 'reached').length, 4, taken.join());
  const count = await stored('2026-03-01');
  assert.equal(await countRead(asking(), 2, at), 'reached');
  assert.equal(await stored('2026-03-01'), count, 'a turned-away reading added to the count');
});

test('the day turns at midnight Pacific time, in summer too', async () => {
  await household.clear();
  assert.equal(await countRead(asking(), 1, Date.parse('2026-07-02T06:59:00Z')), 'counted');
  assert.equal(await countRead(asking(), 1, Date.parse('2026-07-02T07:01:00Z')), 'counted');
  assert.deepEqual([await stored('2026-07-01'), await stored('2026-07-02')], [1, 1]);
});

test('a recipe is read, and marked uncounted, when the count cannot be kept', async t => {
  await household.clear();
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL | Request, init?: RequestInit) =>
    String(url).includes('ai-reads') || String(url).endsWith(':commit') ? Promise.reject(new TypeError('no network')) : real(url, init));
  let asked = 0;
  const { response, uncounted } = await handleRecipeReading(asking(), {
    env: { GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '1' },
    fetchImpl: async () => { asked += 1; return Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }); },
  });
  assert.deepEqual([asked, uncounted], [1, true]);
  assert.notEqual(response.status, 429);
});

test('the count can only go up by one, and only by the household', async () => {
  await household.clear();
  assert.equal(await countRead(asking(STRANGER), 5, Date.parse('2026-04-01T20:00:00Z')), 'uncounted');
  assert.equal(await countRead(asking(), 5, Date.parse('2026-04-01T20:00:00Z')), 'counted');
  const day = doc(household.as(TODD), 'usage', 'ai-reads-2026-04-01');
  await assertFails(setDoc(day, { count: 0 }));
  await assertFails(setDoc(day, { count: 9 }));
  await assertFails(deleteDoc(day));
  await assertFails(setDoc(doc(household.as(STRANGER), 'usage', 'ai-reads-2026-04-02'), { count: 1 }));
  await assertFails(getDoc(doc(household.signedOut(), 'usage', 'ai-reads-2026-04-01')));
});
