import test from 'node:test';
import assert from 'node:assert/strict';

import { geminiModel, modelError, requestBody } from './gemini.js';
import { handleAiReadTest } from './handle-request.js';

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
  ['Google said it is busy', '429 RESOURCE_EXHAUSTED', { status: 429, word: 'RESOURCE_EXHAUSTED', message: 'Slow down' }],
  ['Google refused the request', '403 PERMISSION_DENIED', { status: 403, word: 'PERMISSION_DENIED', message: 'No' }],
  ['Google blocked this location', '400 FAILED_PRECONDITION', { status: 400, word: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' }],
  // No reply came from Google, so there is no status of Google's to show.
  ['Google did not answer', undefined, { status: 503, message: 'The AI took too long to answer', noReply: true }],
  ['The reply was not readable', undefined, { message: 'The AI answer could not be read' }],
]) {
  test(`a recipe that did not run says "${reason}"`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    // Busy answers are retried after real waits, so let the mocked clock run them.
    const clock = setInterval(() => t.mock.timers.tick(20000), 1);
    t.after(() => clearInterval(clock));
    const { response } = await run(JSON.stringify({ from: 0, count: 1 }), { fakeModel: async () => { throw Object.assign(new Error(failure.message), failure); } });
    const [recipe] = (await response.json()).results;
    assert.equal(recipe.notRun, reason);
    assert.equal(recipe.detail, detail);
  });
}

test('an error message that holds the key has it taken out', () => {
  const error = modelError('secret-key-123', 400, 'INVALID_ARGUMENT Bad key secret-key-123 (secret-key-123)');
  assert.equal(error.status, 400);
  assert.equal(error.message, 'INVALID_ARGUMENT Bad key [key] ([key])');
});

const FAKE_KEY = 'AIza"Fake\\Key-9_x.z/q';
const percent = (key, upper) => [...Buffer.from(key)].map(byte => `%${byte.toString(16).padStart(2, '0')[upper ? 'toUpperCase' : 'toLowerCase']()}`).join('');

for (const [form, written] of [
  ['literal', FAKE_KEY],
  ['in another case', FAKE_KEY.toUpperCase()],
  ['JSON-quoted', JSON.stringify(FAKE_KEY)],
  ['URL-encoded', encodeURIComponent(FAKE_KEY)],
  ['fully percent-encoded, upper case', percent(FAKE_KEY, true)],
  ['fully percent-encoded, lower case', percent(FAKE_KEY, false)],
]) {
  test(`the key is taken out of an error when it is ${form}`, () => {
    const { message } = modelError(FAKE_KEY, 400, `Bad key ${written} sent`);
    assert.equal(message.replaceAll('"', ''), 'Bad key [key] sent');
  });
}

test('anything that looks like a credential is taken out of an error, and ordinary status words stay', () => {
  const { message } = modelError('secret-key-123', 400, 'FAILED_PRECONDITION token ya29_Not-the-key-0123456789 refused');
  assert.equal(message, 'FAILED_PRECONDITION token [removed] refused');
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
