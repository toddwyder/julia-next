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
  const taken = await Promise.all(Array.from({ length: 3 }, () => countRead(asking(), 2, at)));
  assert.equal(taken.filter(result => result === 'counted').length, 2, taken.join());
  // The one left over is refused, never let through uncounted.
  assert.ok(taken.every(result => ['counted', 'reached', 'contended'].includes(result)), taken.join());
  assert.equal(await countRead(asking(), 2, at), 'reached');
  assert.equal(await stored('2026-03-01'), 2);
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
    fetchImpl: async () => { asked += 1; throw new TypeError('no network'); },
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

// The emulator's own REST door, for writes the browser SDK cannot express: it
// sends a whole number as an integer, never as a double.
const documents = () => `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${household.projectId}/databases/(default)/documents`;
const put = (day: string, value: object, authorization = 'Bearer owner') => fetch(`${documents()}/usage/ai-reads-${day}`, {
  method: 'PATCH', headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { count: value } }),
});
const member = () => asking().headers.get('authorization')!;
const kept = async (day: string) => (await (await fetch(`${documents()}/usage/ai-reads-${day}`, { headers: { Authorization: 'Bearer owner' } })).json()).fields?.count;

test('the household cannot store a count that is not a whole number', async () => {
  await household.clear();
  assert.equal((await put('2026-05-01', { doubleValue: 1 }, member())).status, 403);
  assert.equal((await put('2026-05-01', { integerValue: '1' }, member())).status, 200);
  assert.equal((await put('2026-05-01', { doubleValue: 2 }, member())).status, 403);
});

test('a count stored as a double is still counted, and one that is no count stops reading', async () => {
  await household.clear();
  const at = Date.parse('2026-05-02T20:00:00Z');
  await put('2026-05-02', { doubleValue: 1 });
  assert.equal(await countRead(asking(), 2, at), 'counted');
  assert.deepEqual(await kept('2026-05-02'), { integerValue: '2' });
  for (const value of [{ doubleValue: 2 }, { doubleValue: 0.5 }, { stringValue: '0' }]) {
    await put('2026-05-02', value);
    assert.equal(await countRead(asking(), 2, at), 'reached', JSON.stringify(value));
  }
});

test('turned-away readings leave the count at the limit, so a raised limit has room', async () => {
  await household.clear();
  const at = Date.parse('2026-05-03T20:00:00Z');
  await countRead(asking(), 2, at);
  const taken = await Promise.all(Array.from({ length: 2 }, () => countRead(asking(), 2, at)));
  assert.equal(taken.filter(result => result === 'counted').length, 1, taken.join());
  assert.equal(await stored('2026-05-03'), 2);
  assert.equal(await countRead(asking(), 3, at), 'counted');
});

test('a caller who leaves while the count is looked up takes no place and asks no AI', async t => {
  await household.clear();
  const caller = new AbortController();
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('/usage/ai-reads-')) caller.abort();
    return real(url, init);
  });
  let asked = 0;
  const request = new Request(asking(), { signal: caller.signal });
  const { response } = await handleRecipeReading(request, {
    env: { GEMINI_API_KEY: 'not-a-real-key' }, now: () => Date.parse('2026-05-04T20:00:00Z'),
    fetchImpl: async () => { asked += 1; throw new TypeError('no network'); },
  });
  assert.deepEqual([response.status, asked, await stored('2026-05-04')], [499, 0, undefined]);
});

test('a count that others keep changing refuses the reading', async t => {
  await household.clear();
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string | URL | Request, init?: RequestInit) =>
    String(url).endsWith(':commit') ? Promise.resolve(new Response('{}', { status: 409 })) : real(url, init));
  assert.equal(await countRead(asking(), 5, Date.parse('2026-05-05T20:00:00Z')), 'contended');
});

test('nothing in the usage collection but a day\'s count can be touched', async () => {
  await household.clear();
  await household.admin(db => setDoc(doc(db, 'usage', 'other'), { count: 1 }));
  const db = household.as(TODD);
  await assertFails(getDoc(doc(db, 'usage', 'other')));
  await assertFails(setDoc(doc(db, 'usage', 'other'), { count: 2 }));
  await assertFails(deleteDoc(doc(db, 'usage', 'other')));
});
