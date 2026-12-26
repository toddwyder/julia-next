import test from 'node:test';
import assert from 'node:assert/strict';

import { geminiModel, requestBody } from './gemini.js';
import { handleAiReadTest } from './handle-request.js';
import { ModelError } from './read-recipe.js';

const sample = [{ title: 'One', lines: ['2 eggs'] }, { title: 'Two', lines: ['Salt'] }];
const DEMO = { JULIA_PREVIEW_DEMO: '1', JULIA_AI_READ_FAKE: '1' };
const read = async () => ({ ingredients: [{ index: 1, quantity: null, unit: null, name: 'egg', notes: null }] });
const post = (body, headers) => new Request('http://julia.example/api/ai-read-test', { method: 'POST', body, headers });
const run = (body, { env = DEMO, fakeModel = read } = {}) => handleAiReadTest(post(body), { env, sample, fakeModel });
const everything = JSON.stringify({ from: 0, count: 2 });

test('an empty, invalid or out-of-sample request is refused and reads nothing', async () => {
  let asked = 0;
  const fakeModel = async () => { asked += 1; return read(); };
  for (const body of [undefined, '', 'not json', 'null', '{}', '{"from":0}', '{"count":1}', '{"from":-1,"count":1}', '{"from":0,"count":0}', '{"from":0,"count":3}', '{"from":2,"count":1}', '{"from":0.5,"count":1}', '{"from":"0","count":1}']) {
    const { response, event } = await run(body, { fakeModel });
    assert.equal(response.status, 400, String(body));
    assert.equal(event, null);
  }
  assert.equal(asked, 0);
});

test('a second run is turned away while one is going, and the next one after it is let in', async () => {
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  let started;
  const going = new Promise(resolve => { started = resolve; });
  const first = run(everything, { fakeModel: async () => { started(); await held; return read(); } });
  await going;
  const { response } = await run(everything);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).message, 'A run is already going. Wait for it to finish.');
  answer();
  assert.equal((await first).response.status, 200);
  assert.equal((await run(everything)).response.status, 200);
});

test('with the AI key set, the fake switch serves no made-up answers to someone who has not signed in', async () => {
  const { response } = await run(everything, { env: { ...DEMO, GEMINI_API_KEY: 'not-a-real-key' }, fakeModel: () => assert.fail('the fake model was asked') });
  assert.equal(response.status, 403);
  assert.match((await response.json()).message, /only on the live site/);
});

for (const [reason, detail, failure] of [
  ['Google said it is busy', '429 RESOURCE_EXHAUSTED', { status: 429, word: 'RESOURCE_EXHAUSTED' }],
  ['Google refused the request', '403 PERMISSION_DENIED', { status: 403, word: 'PERMISSION_DENIED' }],
  ['Google blocked this location', '400 FAILED_PRECONDITION', { status: 400, word: 'FAILED_PRECONDITION', blocked: true }],
  // No reply came from Google, so there is no status of Google's to show.
  ['Google did not answer', undefined, { status: 503, noReply: true }],
  ['The reply was not readable', undefined, {}],
]) {
  test(`a recipe that did not run says "${reason}"`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    // Busy answers are retried after real waits, so let the mocked clock run them.
    const clock = setInterval(() => t.mock.timers.tick(20000), 1);
    t.after(() => clearInterval(clock));
    const { response } = await run(JSON.stringify({ from: 0, count: 1 }), { fakeModel: async () => { throw new ModelError('fixed', failure); } });
    const [recipe] = (await response.json()).results;
    assert.equal(recipe.notRun, reason);
    assert.equal(recipe.detail, detail);
  });
}

const FAKE_KEY = 'AIza"Fake\\Key-9_x.z/q';
const percent = (key, upper) => [...Buffer.from(key)].map(byte => `%${byte.toString(16).padStart(2, '0')[upper ? 'toUpperCase' : 'toLowerCase']()}`).join('');
// Everything a logger or error reporter could read off an error.
const allOf = error => [error.message, error.stack, String(error.cause), JSON.stringify(error)].join('\n');
const leaky = () => new TypeError(`Headers.append: "${FAKE_KEY}" is an invalid header value`, { cause: new Error(`cause ${FAKE_KEY}`) });
const thrownBy = promise => promise.then(() => assert.fail('it answered'), error => error);

test('a fetch that rejects with the key in its message gives a fixed message and no cause', async () => {
  const error = await thrownBy(geminiModel({ apiKey: FAKE_KEY, fetchImpl: async () => { throw leaky(); } })('prompt', {}));
  assert.equal(error.message, 'Gemini request failed');
  assert.equal(error.cause, undefined);
  assert.ok(!allOf(error).includes(FAKE_KEY));
});

test('nothing Google wrote is in the error for a refused or unreadable reply', async () => {
  for (const fetchImpl of [
    async () => Response.json({ error: { status: FAKE_KEY, message: FAKE_KEY } }, { status: 400 }),
    async () => Response.json({ candidates: [{ finishReason: FAKE_KEY, content: { parts: [{ text: FAKE_KEY }] } }] }),
  ]) {
    const error = await thrownBy(geminiModel({ apiKey: FAKE_KEY, fetchImpl })('prompt', {}));
    assert.equal(error.cause, undefined);
    assert.ok(!allOf(error).includes(FAKE_KEY));
  }
});

test('a model throw with the key in its message and cause gives a fixed 500, escapes nowhere and logs nothing of it', async t => {
  const log = t.mock.method(console, 'error', () => {});
  // Resolving at all is the point: nothing is left for Next's error hook to capture.
  const { response, event } = await run(everything, { fakeModel: async () => { throw leaky(); } });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'The test failed on the server.' });
  assert.equal(event, null);
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['ai-read-test failed']]);
  // The lock was let go.
  assert.equal((await run(everything)).response.status, 200);
});

test('an error whose name itself throws the key still gives a fixed 500 and logs nothing of it', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const booby = new Error('x');
  Object.defineProperty(booby, 'name', { get() { throw new Error(`name read ${FAKE_KEY}`); } });
  const { response, event } = await run(everything, { fakeModel: async () => { throw booby; } });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'The test failed on the server.' });
  assert.equal(event, null);
  assert.ok(!JSON.stringify(log.mock.calls.map(call => call.arguments)).includes(FAKE_KEY));
});

test('a failure outside the model is answered the same way', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const { response } = await handleAiReadTest(post(everything), { env: DEMO, sample: null, fakeModel: read });
  assert.equal(response.status, 500);
  assert.equal(log.mock.callCount(), 1);
});

// What the browser receives when Google answers with this error, through the real client.
async function browserGets(error, status = 403) {
  const fetchImpl = async () => Response.json({ error }, { status });
  const { response } = await run(JSON.stringify({ from: 0, count: 1 }), { fakeModel: geminiModel({ apiKey: FAKE_KEY, fetchImpl }) });
  return (await response.json()).results;
}
const refusedRecipe = detail => [{ title: 'One', lines: [{ line: '2 eggs' }], notRun: 'Google refused the request', detail, refused: true }];
const half = FAKE_KEY.slice(0, FAKE_KEY.length / 2);

for (const [form, message] of [
  ['plain', `Bad key ${FAKE_KEY}`],
  ['split in two', `Bad key ${half} ${FAKE_KEY.slice(half.length)}`],
  ['cut in half', `Bad key ${half}...`],
  ['JSON-quoted', `Bad request {"key":${JSON.stringify(FAKE_KEY)}}`],
  ['percent-encoded', `Bad key ${percent(FAKE_KEY, true)}`],
  ['partly percent-encoded', `Bad key ${percent(half, false)}${FAKE_KEY.slice(half.length)}`],
  ['in base64', `Bad key ${Buffer.from(FAKE_KEY).toString('base64')}`],
]) {
  test(`nothing Google wrote reaches the browser when its error holds the key ${form}`, async () => {
    assert.deepEqual(await browserGets({ status: 'PERMISSION_DENIED', message }), refusedRecipe('403 PERMISSION_DENIED'));
  });
}

test('a status word that is not on the list is dropped', async () => {
  for (const status of [FAKE_KEY, 'ABORTED', 'permission_denied', ['PERMISSION_DENIED']]) {
    assert.deepEqual(await browserGets({ status, message: FAKE_KEY }), refusedRecipe('403'));
  }
});

test('the request to the AI caps how much it may answer', () => {
  assert.equal(requestBody('prompt', {}).generationConfig.maxOutputTokens, 8192);
});
