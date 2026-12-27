import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { householdEmulator, TODD } from '../../../../../lib/household-emulator.ts';
import { readingAnswer } from '../../../../../lib/import-review.js';
import { SAMPLE_ANSWER, SAMPLE_RECIPE } from '../../../../../lib/recipe-reading/stand-in.js';

// The count lives in Firestore, whose address is read as the handler loads, so the emulators start first.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { handleRecipeReading } = await import('../../../../../lib/recipe-reading/handle-request.ts');
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedIn() {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: TODD.uid, user_id: TODD.uid, iat: now, auth_time: now, exp: now + 3600, email: TODD.email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

// The real AI is not asked here: the handler is given a stand-in for Google that counts its calls.
test("Julia reads at most about 200 recipes a day, then tells the person plainly that today's limit is reached and to try tomorrow.", async () => {
  let asked = 0;
  const fetchImpl = async () => {
    asked += 1;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(SAMPLE_ANSWER) }] } }] });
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
  for (const time of ['2026-12-27T07:50:00Z', '2026-12-27T07:55:00Z']) assert.equal((await readAt(time)).status, 200);
  const third = await readAt('2026-12-27T07:59:00Z');
  assert.equal(third.shown, 'Today’s reading limit is reached. Try again tomorrow. (HTTP 429)');
  assert.equal(third.outcome, 'daily-limit');
  assert.equal(asked, 2);

  // Midnight Pacific time starts a new day.
  assert.equal((await readAt('2026-12-27T08:01:00Z')).status, 200);
  assert.equal(asked, 3);
});
