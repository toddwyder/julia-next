import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../../app/api/recipe-reading/route.ts';

import { geminiModel, requestBody } from './gemini.js';
import { handleRecipeReading, logReading, standInAllowed, type Model } from './handle-request.ts';
import { ANSWER_SCHEMA, ModelError } from './read-recipe.js';
import { SAMPLE_ANSWER, SAMPLE_RECIPE } from './stand-in.js';

// A preview build with no AI key: nobody signs in and the stand-in answers.
const DEMO = { JULIA_PREVIEW_DEMO: '1', JULIA_AI_READ_FAKE: '1' };
// The household's own server, with the key set. Sign-in is skipped the same way
// only so that these tests can reach the real adapter.
const text = { ingredients: SAMPLE_RECIPE.ingredients, steps: SAMPLE_RECIPE.steps };
const body = JSON.stringify(text);
type Options = Parameters<typeof handleRecipeReading>[1];
const post = (sent: string) => new Request('http://julia.example/api/recipe-reading', { method: 'POST', body: sent });
const run = (sent = body, options: Partial<Options> = {}) => handleRecipeReading(post(sent), { env: DEMO, sleep: async () => {}, ...options });
const message = async (response: Response) => (await response.json()).message;

test('the stand-in\'s recipe is answered with a reading and counts only in the log', async () => {
  const { response, event } = await run();
  assert.equal(response.status, 200);
  const answered = await response.json();
  assert.equal(answered.standIn, true);
  assert.deepEqual(answered.flags, []);
  assert.equal(answered.reading.version, 1);
  assert.ok(event);
  assert.deepEqual(Object.keys(event).sort(), ['flags', 'ingredients', 'ms', 'outcome', 'steps', 'unitsPutBack', 'weightsPutBack']);
  assert.deepEqual([event.outcome, event.ingredients, event.steps], ['ok', 5, 5]);
});

test('any other recipe is answered as Google answers a place it does not serve', async () => {
  const { response, event } = await run(JSON.stringify({ ingredients: '1 egg', steps: 'Fry.' }));
  assert.equal(response.status, 502);
  assert.equal(await message(response), 'Google does not let its AI be used from where the server is. Google\'s answer: 400 FAILED_PRECONDITION.');
  assert.equal(event?.outcome, 'blocked');
});

test('a request with no ingredients, too much text or no JSON is refused and asks no one', async () => {
  const standIn = () => assert.fail('the model was asked');
  for (const sent of ['', 'not json', 'null', '{}', '{"ingredients":"1 egg"}', '{"ingredients":" \\n ","steps":"Fry."}', '{"ingredients":12,"steps":""}',
    JSON.stringify({ ingredients: 'x'.repeat(20_001), steps: '' }), JSON.stringify({ ingredients: '1 egg\n'.repeat(201), steps: '' }), JSON.stringify({ ingredients: '1 egg', steps: 'x'.repeat(40_001) })]) {
    const { response, event } = await run(sent, { standIn });
    assert.equal(response.status, 400, sent?.slice(0, 40));
    assert.equal(event, null);
  }
});

test('the stand-in is for emulator and preview builds without a key, never production', () => {
  const local = { JULIA_AI_READ_FAKE: '1', NEXT_PUBLIC_FIREBASE_EMULATOR: '1' };
  for (const env of [DEMO, local, { JULIA_AI_READ_FAKE: '1', VERCEL: '1', VERCEL_ENV: 'preview' }]) assert.equal(standInAllowed(env), true, JSON.stringify(env));
  for (const env of [
    { ...DEMO, JULIA_AI_READ_FAKE: undefined }, { ...DEMO, GEMINI_API_KEY: 'k' }, { ...local, VERCEL_ENV: 'production' },
    { ...local, VERCEL_TARGET_ENV: 'production' }, { ...local, VERCEL: '1' }, { JULIA_AI_READ_FAKE: '1' },
    { JULIA_AI_READ_FAKE: '1', VERCEL: '1', VERCEL_ENV: 'production', JULIA_PREVIEW_DEMO: '1' },
  ]) assert.equal(standInAllowed(env), false, JSON.stringify(env));
});

test('without the key the answer says so, and a preview never uses the key', async () => {
  const none = await run(body, { env: { JULIA_PREVIEW_DEMO: '1' } });
  assert.equal(none.response.status, 503);
  assert.match(await message(none.response), /GEMINI_API_KEY is missing/);
  const preview = await run(body, { env: { ...DEMO, GEMINI_API_KEY: 'not-a-real-key' }, standIn: () => assert.fail('asked') });
  assert.equal(preview.response.status, 403);
  assert.match(await message(preview.response), /only on the live site/);
});

test('a second reading is turned away while one is going, and the next one after it is let in', async () => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let started = () => {};
  const going = new Promise<void>(resolve => { started = resolve; });
  const first = run(body, { standIn: async () => { started(); await held; return structuredClone(SAMPLE_ANSWER); } });
  await going;
  const { response } = await run();
  assert.equal(response.status, 429);
  assert.equal(await message(response), 'Julia is already reading a recipe. Try again in a moment.');
  release();
  assert.equal((await first).response.status, 200);
  assert.equal((await run()).response.status, 200);
});

test('a busy AI is asked again with growing waits, then answered in plain words', async () => {
  const waits: number[] = [];
  let asked = 0;
  const { response, event } = await run(body, {
    sleep: async (ms: number) => { waits.push(ms); },
    standIn: async () => { asked += 1; throw new ModelError('fixed', { status: 429, word: 'RESOURCE_EXHAUSTED' }); },
  });
  assert.deepEqual([asked, waits, response.status, event?.outcome], [3, [2000, 5000], 503, 'busy']);
  assert.match(await message(response), /busy.*429 RESOURCE_EXHAUSTED/);
});

for (const [outcome, status, facts] of [
  ['refused', 502, { status: 403, word: 'PERMISSION_DENIED' }],
  ['timeout', 504, { timedOut: true }],
  ['no-reply', 502, { noReply: true }],
  ['broken', 502, { broken: true }],
]) {
  test(`an AI failure of kind "${outcome}" is asked once and answered ${status}`, async () => {
    let asked = 0;
    const { response, event } = await run(body, { standIn: async () => { asked += 1; throw new ModelError('fixed', facts); } });
    assert.deepEqual([asked, response.status, event?.outcome], [1, status, outcome]);
    assert.ok((await message(response)).length > 10);
  });
}

const FAKE_KEY = 'AIza"Fake\\Key-9_x.z/q';
// Everything a logger or error reporter could read off an error.
const allOf = (error: Error) => [error.message, error.stack, String(error.cause), JSON.stringify(error)].join('\n');
const leaky = () => new TypeError(`Headers.append: "${FAKE_KEY}" is an invalid header value`, { cause: new Error(`cause ${FAKE_KEY}`) });
const thrownBy = (promise: Promise<unknown>) => promise.then(() => assert.fail('it answered'), (error: Error & { status?: number; word?: string }) => error);
const asks = (fetchImpl: typeof fetch) => geminiModel({ apiKey: FAKE_KEY, fetchImpl })('prompt', ANSWER_SCHEMA);

test('a request that rejects with the key in its message gives a fixed message and no cause', async () => {
  const error = await thrownBy(asks(async () => { throw leaky(); }));
  assert.equal(error.message, 'Gemini request failed');
  assert.equal(error.cause, undefined);
  assert.ok(!allOf(error).includes(FAKE_KEY));
});

test('nothing the AI service wrote is in the error for a refused or unreadable reply', async () => {
  for (const fetchImpl of [
    async () => Response.json({ error: { status: FAKE_KEY, message: FAKE_KEY } }, { status: 400 }),
    async () => Response.json({ candidates: [{ finishReason: FAKE_KEY, content: { parts: [{ text: FAKE_KEY }] } }] }),
  ]) {
    const error = await thrownBy(asks(fetchImpl));
    assert.equal(error.cause, undefined);
    assert.ok(!allOf(error).includes(FAKE_KEY));
  }
});

test('a throw with the key in its message and cause gives a fixed 500, escapes nowhere and logs nothing of it', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const booby = new Error('x');
  Object.defineProperty(booby, 'name', { get() { throw new Error(`name read ${FAKE_KEY}`); } });
  for (const thrown of [leaky(), booby]) {
    // Resolving at all is the point: nothing is left for Next's error hook to capture.
    const { response, event } = await run(body, { standIn: async () => { throw thrown; } });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: 'The reading failed on the server.' });
    assert.deepEqual(event, { outcome: 'failed' });
  }
  assert.ok(!JSON.stringify(log.mock.calls.map(call => call.arguments)).includes(FAKE_KEY));
  // The lock was let go.
  assert.equal((await run()).response.status, 200);
});

test('the request caps how much may be answered, and names the schema the way the service does', () => {
  const { generationConfig } = requestBody('prompt', ANSWER_SCHEMA);
  assert.equal(generationConfig.maxOutputTokens, 16384);
  const { quantity } = generationConfig.responseSchema.properties.ingredients.items.properties;
  assert.deepEqual(quantity, { type: 'NUMBER', nullable: true });
  assert.equal(generationConfig.responseSchema.type, 'OBJECT');
});

const answered = () => Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
const rejected = (word: string) => () => Response.json({ error: { status: word, message: 'x' } }, { status: 400 });
/** A stand-in fetch that gives one reply for each request and keeps what was sent. */
function replying(...replies: (() => Response)[]) {
  const sent: { thinking: unknown; body: { generationConfig: { thinkingConfig?: unknown } }; signal: AbortSignal | null | undefined }[] = [];
  const fetchImpl = async (url: unknown, init?: RequestInit) => {
    const body = String(init?.body);
    const signal = init?.signal;
    sent.push({ thinking: JSON.parse(body).generationConfig.thinkingConfig, body: JSON.parse(body), signal });
    return replies[sent.length - 1]();
  };
  return { sent, fetchImpl };
}

test('hidden thinking is turned off, and one request is enough when the model accepts that', async () => {
  const { sent, fetchImpl } = replying(answered);
  assert.deepEqual(await asks(fetchImpl), { ok: true });
  assert.deepEqual(sent.map(request => request.thinking), [{ thinkingBudget: 0 }]);
});

test('a model that refuses the thinking setting is asked once more without it, in the same time limit', async () => {
  const { sent, fetchImpl } = replying(rejected('INVALID_ARGUMENT'), answered);
  assert.deepEqual(await asks(fetchImpl), { ok: true });
  assert.deepEqual(sent.map(request => request.thinking), [{ thinkingBudget: 0 }, undefined]);
  assert.equal(sent[1].signal, sent[0].signal);
  delete sent[0].body.generationConfig.thinkingConfig;
  assert.deepEqual(sent[1].body, sent[0].body);
});

test('a second refusal is the plain failure, and no other refusal is asked again', async () => {
  for (const [word, requests] of [['INVALID_ARGUMENT', 2], ['FAILED_PRECONDITION', 1]] as const) {
    const { sent, fetchImpl } = replying(rejected(word), rejected(word));
    const error = await thrownBy(asks(fetchImpl));
    assert.deepEqual([sent.length, error.message, error.status, error.word], [requests, 'Gemini refused the request', 400, word]);
  }
});

test('one try may take 40 seconds', async () => {
  let given: number | undefined;
  await run(body, { standIn: async (prompt, schema, options) => { given = options?.timeoutMs; return SAMPLE_ANSWER; } });
  assert.equal(given, 40_000);
});

test('the key goes in a header and not in the address, and the model id can be changed', async () => {
  let sent: { url: string; headers: Record<string, string> } | undefined;
  await geminiModel({ apiKey: FAKE_KEY, model: 'another', fetchImpl: async (url, options) => {
    sent = { url: String(url), headers: options?.headers as Record<string, string> };
    return Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
  } })('prompt', ANSWER_SCHEMA);
  assert.match(sent!.url, /models\/another:generateContent$/);
  assert.equal(sent!.headers['x-goog-api-key'], FAKE_KEY);
  assert.ok(!sent!.url.includes('AIza'));
});

const URL_ = 'http://julia.example/api/recipe-reading';
// Node needs `duplex` to send a stream; the DOM's RequestInit does not list it.
const streamed = (body: ReadableStream) => new Request(URL_, { method: 'POST', body, duplex: 'half' } as RequestInit);
const demo = (request: Request, options: Partial<Options> = {}) => handleRecipeReading(request, { env: DEMO, sleep: async () => {}, ...options });
const unasked = async () => assert.fail('the model was asked');
const TOO_BIG = 'That is too much text for Julia to read at once.';

test('a body over 120,000 bytes is refused with 413, extra fields counted, and one at the cap is read', async () => {
  const sized = (bytes: number) => JSON.stringify({ ...text, extra: 'x'.repeat(bytes - Buffer.byteLength(JSON.stringify({ ...text, extra: '' }))) });
  for (const bytes of [120_001, 2_000_000]) {
    const { response, event } = await run(sized(bytes), { standIn: unasked });
    assert.deepEqual([response.status, await message(response), event], [413, TOO_BIG, null]);
  }
  assert.equal((await run(sized(120_000))).response.status, 200);
});

test('a declared length over the cap is refused without reading the body', async () => {
  const request = new Request(URL_, { method: 'POST', body, headers: { 'content-length': '120001' } });
  const { response } = await demo(request, { standIn: unasked });
  assert.equal(response.status, 413);
  assert.equal(request.bodyUsed, false);
});

test('a body with no declared length is given up as soon as it passes the cap', async () => {
  let sent = 0;
  let cancelled = false;
  const endless = new ReadableStream({
    pull(controller) { if (++sent > 100) controller.close(); else controller.enqueue(new Uint8Array(50_000).fill(32)); },
    cancel() { cancelled = true; },
  });
  const { response } = await demo(streamed(endless), { standIn: unasked });
  assert.equal(response.status, 413);
  assert.ok(cancelled && sent < 10, `${sent} chunks were taken`);
});

/** A request whose caller can go away, and a promise that settles when `begun` is called. */
function leaving() {
  const caller = new AbortController();
  let begun = () => {};
  const started = new Promise<void>(resolve => { begun = resolve; });
  return { caller, started, begun, request: new Request(URL_, { method: 'POST', body, signal: caller.signal }) };
}
const never = () => new Promise<never>(() => {});

test('when the caller goes away the model is told, and the next reading may start at once', { timeout: 2000 }, async () => {
  const { caller, started, begun, request } = leaving();
  let given: AbortSignal | undefined;
  const pending = demo(request, { standIn: (prompt, schema, options) => { given = options?.signal; begun(); return never(); } });
  await started;
  caller.abort();
  const { response, event } = await pending;
  assert.equal(given?.aborted, true);
  assert.deepEqual([response.status, event?.outcome], [499, 'cancelled']);
  assert.equal((await run()).response.status, 200);
});

test('a caller who goes away during a retry wait frees the reading and nothing more is asked', { timeout: 2000 }, async () => {
  const { caller, started, begun, request } = leaving();
  let asked = 0;
  const pending = demo(request, {
    standIn: async () => { asked += 1; throw new ModelError('fixed', { status: 429 }); },
    sleep: () => { begun(); return never(); },
  });
  await started;
  caller.abort();
  assert.deepEqual([(await pending).event?.outcome, asked], ['cancelled', 1]);
  assert.equal((await run()).response.status, 200);
});

test('the outbound request to Google is cancelled with the caller\'s own', { timeout: 2000 }, async () => {
  const caller = new AbortController();
  let outbound: AbortSignal | undefined;
  const fetchImpl = (url: unknown, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const signal = init!.signal!;
    outbound = signal;
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  const model: Model = geminiModel({ apiKey: FAKE_KEY, fetchImpl });
  const pending = model('prompt', ANSWER_SCHEMA, { signal: caller.signal });
  caller.abort();
  await assert.rejects(pending, { message: 'Gemini request failed', noReply: true });
  assert.equal(outbound?.aborted, true);
});

test('Vercel is asked to tell the reading route when its caller goes away', () => {
  const { functions } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  assert.equal(functions['app/api/recipe-reading/route.ts'].supportsCancellation, true);
});

const broken = () => { throw new Error(`logger ${FAKE_KEY}`); };

test('a console that throws does not change the fixed answer to a failure', async t => {
  t.mock.method(console, 'error', broken);
  const { response, event } = await run(body, { standIn: async () => { throw leaky(); } });
  assert.deepEqual([response.status, await response.json(), event], [500, { message: 'The reading failed on the server.' }, { outcome: 'failed' }]);
});

test('logging that cannot run or throws does not take the answer with it', async t => {
  t.mock.method(console, 'info', broken);
  await logReading({ outcome: 'ok' }, null);
  // Called outside a Next request, `after` itself throws.
  const before = { ...process.env };
  Object.assign(process.env, DEMO);
  t.after(() => { process.env = before; });
  const response = await POST(post(body));
  assert.equal(response.status, 200);
});

test('a weight the AI left out is answered in the note, and counted in the log', async () => {
  const dropped = { ingredients: [{ id: 'i1', line: 0, quantity: 1, unit: 'cup', name: 'caster sugar', notes: null, icon: null }], steps: [{ line: 0, uses: [] }] };
  const { response, event } = await run(JSON.stringify({ ingredients: '1 cup (200g) caster sugar', steps: 'Stir.' }), { standIn: async () => dropped });
  assert.equal((await response.json()).reading.ingredients[0].notes, '200g');
  assert.equal(event?.weightsPutBack, 1);
});

test('a unit the AI left out is answered on the amount, and counted in the log', async () => {
  const dropped = { ingredients: [{ id: 'i1', line: 0, quantity: 1.2, unit: null, name: 'vegetable stock', notes: 'hot, 1.2 litres', icon: null }], steps: [{ line: 0, uses: [] }] };
  const { response, event } = await run(JSON.stringify({ ingredients: '1.2 litres hot vegetable stock', steps: 'Stir.' }), { standIn: async () => dropped });
  assert.equal((await response.json()).reading.ingredients[0].unit, 'l');
  assert.equal(event?.unitsPutBack, 1);
});
