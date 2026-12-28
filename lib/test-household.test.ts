// The wall around the test household: what each side can reach under the real firestore.rules,
// and which data an account is sent to.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';

import { householdEmulator, STRANGER, TODD } from './household-emulator.ts';
import { testTag } from './test-events.ts';
import { claimedEmail, libraryFor, TEST_EMAIL } from './test-household.ts';

const SMOKE = { uid: 'smoke', email: TEST_EMAIL };
let household: Awaited<ReturnType<typeof householdEmulator>>;
before(async () => { household = await householdEmulator(); });
after(() => household?.stop());

const recipe = (id: string) => ({ id, title: 'Smoke stew', ingredients: '1 leek', steps: 'Simmer.', createdAt: '2026-12-28T00:00:00.000Z' });
const testMembers = (...emails: string[]) => household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails }));

beforeEach(async () => {
  await household.clear();
  await testMembers(TEST_EMAIL);
  await household.admin(db => setDoc(doc(db, 'recipes', 'real'), recipe('real')));
  await household.admin(db => setDoc(doc(db, 'testRecipes', 'fake'), recipe('fake')));
});

test('the test account can use its own library, and delete from it', async () => {
  const db = household.as(SMOKE);
  await assertSucceeds(getDoc(doc(db, 'testHousehold', 'members')));
  await assertSucceeds(getDocs(collection(db, 'testRecipes')));
  await assertSucceeds(setDoc(doc(db, 'testRecipes', 'r1'), recipe('r1')));
  await assertSucceeds(deleteDoc(doc(db, 'testRecipes', 'r1')));
  await assertSucceeds(setDoc(doc(db, 'testUsage', 'ai-reads-2026-12-28'), { count: 1 }));
});

test('the test account can reach nothing of the real household, even if put on its list', async () => {
  const db = household.as(SMOKE);
  for (const listed of [false, true]) {
    if (listed) await household.admin(admin => setDoc(doc(admin, 'household', 'members'), { emails: [TODD.email, TEST_EMAIL] }));
    await assertFails(getDoc(doc(db, 'household', 'members')));
    await assertFails(getDoc(doc(db, 'recipes', 'real')));
    await assertFails(getDocs(collection(db, 'recipes')));
    await assertFails(setDoc(doc(db, 'recipes', 'r2'), recipe('r2')));
    await assertFails(deleteDoc(doc(db, 'recipes', 'real')));
    await assertFails(setDoc(doc(db, 'usage', 'ai-reads-2026-12-28'), { count: 1 }));
  }
});

test('nobody but the test account can reach the test household, even if put on its list', async () => {
  await testMembers(TEST_EMAIL, TODD.email, STRANGER.email);
  for (const db of [household.as(TODD), household.as(STRANGER), household.as(SMOKE, { verified: false }), household.signedOut()]) {
    await assertFails(getDoc(doc(db, 'testHousehold', 'members')));
    await assertFails(getDoc(doc(db, 'testRecipes', 'fake')));
    await assertFails(setDoc(doc(db, 'testRecipes', 'r3'), recipe('r3')));
  }
});

test('no browser can change either household list', async () => {
  await assertFails(setDoc(doc(household.as(SMOKE), 'testHousehold', 'members'), { emails: [TEST_EMAIL, STRANGER.email] }));
});

test('each account is sent to its own library, and the test one’s events are tagged on production', () => {
  assert.deepEqual(libraryFor(TEST_EMAIL), { members: ['testHousehold', 'members'], recipes: 'testRecipes', usage: 'testUsage' });
  assert.deepEqual(libraryFor(TODD.email), { members: ['household', 'members'], recipes: 'recipes', usage: 'usage' });
  const token = `x.${Buffer.from(JSON.stringify({ email: TEST_EMAIL })).toString('base64url')}.y`;
  assert.equal(claimedEmail(new Request('http://julia.example', { headers: { authorization: `Bearer ${token}` } })), TEST_EMAIL);
  assert.equal(claimedEmail(new Request('http://julia.example', { headers: { authorization: 'Bearer junk' } })), undefined);
  assert.deepEqual(testTag({ VERCEL_ENV: 'production' }, TEST_EMAIL), { test: 'yes' });
  assert.deepEqual(testTag({ VERCEL_ENV: 'production' }, TODD.email), {});
});
