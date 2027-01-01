import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

import { doc, setDoc } from 'firebase/firestore';
import { householdEmulator, TODD, type Person } from '../household-emulator.ts';
import { TEST_EMAIL } from '../test-household.ts';
import { readingAnswer } from '../import-review.ts';
import { REAL_VERCEL_PROJECT_ID } from '../site.ts';
import { addLiveTestGate, HEADER } from '../../scripts/live-check-plan.ts';
import { scratchDir } from '../../scripts/scratch-dir.mjs';
import { SAMPLE_RECIPE } from './stand-in.js';

// The count lives in Firestore, whose address is read as the handler loads, so the emulators start first.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { handleRecipeReading } = await import('./handle-request.ts');
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedIn({ uid, email }: Person = TODD) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

// No request leaves this test for the AI: each one is counted, then refused.
test('the third read of a day with a limit of 2 asks no AI and says so; midnight Pacific starts a new day', async () => {
  let asked = 0;
  const fetchImpl = async (): Promise<never> => {
    asked += 1;
    throw new TypeError('no network in this test');
  };
  const text = { ingredients: SAMPLE_RECIPE.ingredients, steps: SAMPLE_RECIPE.steps };
  const readAt = async (time: string) => {
    const { response, event } = await handleRecipeReading(
      new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify(text), headers: { authorization: `Bearer ${signedIn()}` } }),
      { env: { GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '2' }, fetchImpl, now: () => Date.parse(time) },
    );
    return { status: response.status, shown: readingAnswer(response.status, await response.json(), text).problem, outcome: event?.outcome };
  };

  // Late evening of 26 December, Pacific time.
  for (const time of ['2026-12-27T07:50:00Z', '2026-12-27T07:55:00Z']) assert.equal((await readAt(time)).outcome, 'no-reply');
  const third = await readAt('2026-12-27T07:59:00Z');
  assert.equal(third.shown, 'Today’s reading limit is reached. Try again tomorrow. (HTTP 429)');
  assert.equal(third.outcome, 'daily-limit');
  assert.equal(asked, 2);

  // Midnight Pacific time starts a new day.
  assert.equal((await readAt('2026-12-27T08:01:00Z')).outcome, 'no-reply');
  assert.equal(asked, 3);
});

test('the test household reads under the same count as the household, and is told when it is used up', async () => {
  await household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
  const text = { ingredients: SAMPLE_RECIPE.ingredients, steps: SAMPLE_RECIPE.steps };
  const readAs = async (person: Person) => {
    const { response, event } = await handleRecipeReading(
      new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify(text), headers: { authorization: `Bearer ${signedIn(person)}` } }),
      { env: { GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '2' }, fetchImpl: async (): Promise<never> => { throw new TypeError('no network in this test'); }, now: () => Date.parse('2026-11-02T20:00:00Z') },
    );
    return { message: (await response.json()).message as string, outcome: event?.outcome };
  };
  const tester = { uid: 'smoke', email: TEST_EMAIL };

  assert.equal((await readAs(tester)).outcome, 'no-reply');
  assert.equal((await readAs(TODD)).outcome, 'no-reply');
  for (const person of [tester, TODD]) {
    assert.deepEqual(await readAs(person), { message: 'Today’s reading limit is reached. Try again tomorrow.', outcome: 'daily-limit' });
  }
});

test('with the day’s count unavailable the test account is refused before the AI is asked; the household still reads', async () => {
  await household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
  const real = globalThis.fetch;
  // Only the count fails: the membership lists still answer.
  globalThis.fetch = async (input, init) => /\/documents(\/usage\/|:commit)/.test(String(input)) ? new Response(null, { status: 503 }) : real(input, init);
  let asked = 0;
  try {
    const text = { ingredients: SAMPLE_RECIPE.ingredients, steps: SAMPLE_RECIPE.steps };
    const readAs = async (person: Person) => {
      const { response, event } = await handleRecipeReading(
        new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify(text), headers: { authorization: `Bearer ${signedIn(person)}` } }),
        { env: { GEMINI_API_KEY: 'not-a-real-key' }, fetchImpl: async (): Promise<never> => { asked += 1; throw new TypeError('no network in this test'); } },
      );
      return { status: response.status, message: (await response.json()).message as string, outcome: event?.outcome };
    };

    assert.deepEqual(await readAs({ uid: 'smoke', email: TEST_EMAIL }), { status: 503, message: 'Julia could not count today’s readings, so she did not read this one. Try again in a moment.', outcome: 'uncounted' });
    assert.equal(asked, 0);
    assert.equal((await readAs(TODD)).outcome, 'no-reply');
    assert.equal(asked, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test('an agent stops at 80% of the day’s reads, and the rest stays for the household', async () => {
  await household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
  const text = { ingredients: SAMPLE_RECIPE.ingredients, steps: SAMPLE_RECIPE.steps };
  const readAs = async (person: Person) => {
    const { event } = await handleRecipeReading(
      new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify(text), headers: { authorization: `Bearer ${signedIn(person)}` } }),
      { env: { GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '5' }, fetchImpl: async (): Promise<never> => { throw new TypeError('no network in this test'); }, now: () => Date.parse('2026-11-05T20:00:00Z') },
    );
    return event?.outcome;
  };
  const tester = { uid: 'smoke', email: TEST_EMAIL };
  for (let read = 1; read <= 4; read++) assert.equal(await readAs(tester), 'no-reply');
  assert.equal(await readAs(tester), 'agent-limit');
  assert.equal(await readAs(TODD), 'no-reply');
  assert.equal(await readAs(TODD), 'daily-limit');
});

test('a server that is not the real Julia, the test site or an emulator run is refused a real AI key', async t => {
  const real = globalThis.fetch;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string | URL | Request, init?: RequestInit) => { asked.push(String(url)); return real(url, init); });
  const { response, event } = await handleRecipeReading(
    new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify({ ingredients: '1 egg', steps: 'Fry.' }), headers: { authorization: `Bearer ${signedIn()}` } }),
    { env: { GEMINI_API_KEY: 'not-a-real-key' } },
  );
  assert.deepEqual([response.status, event?.outcome], [403, 'not-allowed']);
  assert.ok(!asked.some(url => url.includes('generativelanguage')));
});

// live-check's preview: its temporary commit lets the gate's header through (scripts/live-check-plan.ts),
// and nobody is signed in there. Until this test these readings were counted nowhere.
test('a reading on live-check’s preview is counted by the token sent with it, and refused without one', async t => {
  await household.admin(db => setDoc(doc(db, 'testHousehold', 'members'), { emails: [TEST_EMAIL] }));
  const folder = mkdtempSync(join(scratchDir, 'live-gate-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = addLiveTestGate(readFileSync(new URL('./handle-request.ts', import.meta.url), 'utf8'))
    .replace(/from '(\.[^']+)'/g, (_, path) => `from '${new URL(path, import.meta.url).href}'`);
  writeFileSync(join(folder, 'gated.ts'), source);
  const gated = await import(pathToFileURL(join(folder, 'gated.ts')).href) as typeof import('./handle-request.ts');
  let asked = 0;
  const readWith = async (headers: Record<string, string>) => {
    const { event } = await gated.handleRecipeReading(
      new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: JSON.stringify({ ingredients: '1 egg', steps: 'Fry.' }), headers: { [HEADER]: 'gate', ...headers } }),
      {
        env: { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID, JULIA_JOB: 'live-check', JULIA_AI_LIVE_TEST: 'gate', GEMINI_API_KEY: 'not-a-real-key', AI_READS_PER_DAY: '2' },
        fetchImpl: async (): Promise<never> => { asked += 1; throw new TypeError('no network in this test'); }, now: () => Date.parse('2026-11-08T20:00:00Z'),
      },
    );
    return event?.outcome;
  };
  assert.equal(await readWith({}), 'uncounted');
  assert.equal(asked, 0);
  const authorization = `Bearer ${signedIn({ uid: 'smoke', email: TEST_EMAIL })}`;
  for (const outcome of ['no-reply', 'no-reply', 'daily-limit']) assert.equal(await readWith({ authorization }), outcome);
  assert.equal(asked, 2);
});
