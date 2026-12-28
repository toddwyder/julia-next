// The smoke run must never end quietly: each way of failing has its exit code and its line.
// The journey itself is driven for real by `pnpm smoke`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { awaitRunEvent, emptyTestLibrary, LIVE, password, runSteps, smoke, stepCode, wrongTarget, type Step } from './smoke.ts';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { parseRecipeEvent } from '../lib/recipe-events.ts';

const passes = (name: string): Step => ({ name, run: async () => 'seen' });
const breaks = (name: string): Step => ({ name, run: async () => { throw new Error('it broke\nat somewhere'); } });

async function run(prepare: Step[], proving: Step[]) {
  const said: string[] = [];
  return { exit: await runSteps(prepare, proving, line => said.push(line)), text: said.join('\n') };
}

test('a failed step on the live site ends 1, names the step and runs nothing after it', async () => {
  const result = await run([passes('sign in')], [passes('home'), breaks('keep'), passes('cook')]);
  assert.equal(result.exit, 1);
  assert.match(result.text, /FAIL {2}keep: it broke\nSMOKE FAILED at "keep"/);
  assert.doesNotMatch(result.text, /cook|somewhere|PASSED/);
});

test('a run that could not start ends 2 and says it is not a pass', async () => {
  const result = await run([breaks('sign in')], [passes('home')]);
  assert.equal(result.exit, 2);
  assert.match(result.text, /COULD NOT RUN at "sign in". This is not a pass/);
});

test('only a run of every step says passed', async () => {
  assert.deepEqual((await run([passes('a')], [passes('b')])), { exit: 0, text: 'ok    a: seen\nok    b: seen\nSMOKE PASSED' });
});

/** Runs the command with nothing but what is given, and reads the failure lines it wrote. */
function command(args: string[], env: Record<string, string>) {
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./smoke.ts', import.meta.url)), ...args], {
    encoding: 'utf8', env: { PATH: '/nonexistent', HOME: '/nonexistent', JULIA_SMOKE_REPORTS: reports, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const file = join(reports, 'smoke.jsonl');
  const logged = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  rmSync(reports, { recursive: true, force: true });
  return { ...run, logged };
}

test('a command with no address ends 2 and is logged', () => {
  const none = command([], {});
  assert.equal(none.status, 2, none.stderr);
  assert.match(none.stdout, /SMOKE COULD NOT RUN/);
  assert.deepEqual(none.logged.map(entry => [entry.step, entry.exit]), [['start', 2]]);
});

test('a localhost address aimed at the real project is refused before anything is asked of it', () => {
  for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://0.0.0.0:3000']) {
    const run = command([], { JULIA_VERIFY_URL: url, JULIA_TEST_PASSWORD: 'not-the-password-at-all', JULIA_SMOKE_COMMIT: 'a'.repeat(40) });
    assert.equal(run.status, 2, run.stdout);
    assert.match(run.stdout, /refused: .*real project julia-home-261225/, url);
    assert.doesNotMatch(run.stdout, /sign in/);
    assert.equal(run.logged.length, 1);
  }
});

test('a failure before sign-in is logged', () => {
  const run = command([], {
    JULIA_VERIFY_URL: 'http://127.0.0.1:9', NEXT_PUBLIC_FIREBASE_EMULATOR: '1', NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1:9',
    JULIA_TEST_PASSWORD: 'long-enough-password-here', JULIA_SMOKE_COMMIT: 'a'.repeat(40),
  });
  assert.equal(run.status, 1, run.stdout);
  assert.deepEqual(run.logged.map(entry => [entry.step, entry.exit, entry.reported]), [['the address serves this commit', 1, false]]);
});

test('nothing is deleted unless the household is exactly the test household', async () => {
  const session = { idToken: 't', email: TEST_EMAIL };
  const members = (...emails: string[]) => ({ fields: { emails: { arrayValue: { values: emails.map(stringValue => ({ stringValue })) } } } });
  const world = (list: object, doc = 'projects/p/databases/(default)/documents/testRecipes/r1') => {
    const methods: string[] = [];
    const ask = async (url: string, options: { method?: string } = {}) => {
      methods.push(options.method ?? 'GET');
      return { status: 200, answer: url.includes('testHousehold') ? list : { documents: [{ name: doc, fields: {} }] } };
    };
    return { ask, methods };
  };
  for (const [list, who] of [[members('todd@household.test'), session], [members(TEST_EMAIL, 'todd@household.test'), session], [{}, session], [members(TEST_EMAIL), { ...session, email: 'todd@household.test' }]] as const) {
    const here = world(list);
    await assert.rejects(emptyTestLibrary(here.ask as never, who), /test (household|account)/);
    assert.ok(!here.methods.includes('DELETE'));
  }
  const real = world(members(TEST_EMAIL), 'projects/p/databases/(default)/documents/recipes/r1');
  await assert.rejects(emptyTestLibrary(real.ask as never, session), /refusing to delete/);
  assert.ok(!real.methods.includes('DELETE'));
  const right = world(members(TEST_EMAIL));
  assert.equal(await emptyTestLibrary(right.ask as never, session), 1);
  assert.deepEqual(right.methods, ['GET', 'GET', 'DELETE']);
});

test('only this run’s own event satisfies the Axiom check', async () => {
  // Answers a query the way Axiom would for the one clause that tells runs apart.
  const holding = (...runs: string[]) => async (apl: string) => {
    const wanted = /column_ifexists\("run", ""\) == "([^"]+)"/.exec(apl)?.[1];
    return runs.filter(run => !wanted || run === wanted);
  };
  const quick = { tries: 2, pause: 0 };
  await assert.rejects(awaitRunEvent(holding('smoke-earlier'), 'smoke-now', quick), /of run smoke-now/);
  await awaitRunEvent(holding('smoke-earlier', 'smoke-now'), 'smoke-now', quick);
});

test('a failed step is told to whoever records it, as a code the site accepts', async () => {
  const told: unknown[] = [];
  await runSteps([], [breaks('open it again and start cooking')], () => {}, async (...args) => { told.push(args); });
  assert.deepEqual(told, [['open it again and start cooking', 1, 'it broke']]);
  for (const step of ['the run’s events reached Axiom tagged as tests', 'the wall: the test account cannot read the real household']) {
    assert.ok(parseRecipeEvent({ action: 'smoke', outcome: 'failed', code: stepCode(step) }), stepCode(step));
  }
});

const COMMIT = 'a'.repeat(40);

/** Runs the whole smoke against the live address, answering and writing down everything it sends. */
async function watched(answer: (url: string) => Response) {
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  const sent: { url: string; method: string; token: string | undefined; body: string; redirect: string | undefined }[] = [];
  const send = (async (url: string, options: RequestInit = {}) => {
    sent.push({ url, method: options.method ?? 'GET', token: (options.headers as Record<string, string> | undefined)?.Authorization, body: String(options.body ?? ''), redirect: options.redirect });
    return answer(url);
  }) as typeof fetch;
  const kept = [process.env.JULIA_SMOKE_REPORTS, process.env.JULIA_SMOKE_COMMIT];
  process.env.JULIA_SMOKE_REPORTS = reports;
  process.env.JULIA_SMOKE_COMMIT = COMMIT;
  try {
    const said: string[] = [];
    const exit = await smoke(line => said.push(line), reports, { address: LIVE, send, secret: async () => 'a-password-that-is-long' });
    const file = join(reports, 'smoke.jsonl');
    const logged = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
    return { exit, sent, logged, text: said.join('\n') };
  } finally {
    [process.env.JULIA_SMOKE_REPORTS, process.env.JULIA_SMOKE_COMMIT] = kept;
    if (kept[0] === undefined) delete process.env.JULIA_SMOKE_REPORTS;
    if (kept[1] === undefined) delete process.env.JULIA_SMOKE_COMMIT;
    rmSync(reports, { recursive: true, force: true });
  }
}

const health = (commit = COMMIT) => Response.json({ status: 'ok', commit });

test('nothing is signed in, and no token leaves, until the address has served this commit', async () => {
  for (const answer of [() => health('b'.repeat(40)), () => new Response('', { status: 302, headers: { location: 'https://elsewhere.example' } }), () => new Response('down', { status: 503 })]) {
    const run = await watched(answer);
    assert.equal(run.exit, 1, run.text);
    assert.deepEqual(run.sent.map(one => [one.url, one.method, one.token, one.redirect]), [[`${LIVE}/api/health`, 'GET', undefined, 'manual']]);
  }
  for (const url of ['https://elsewhere.example', 'https://julia-next-hazel.vercel.app.evil.example', 'http://julia-next-hazel.vercel.app']) {
    assert.match(wrongTarget(url, false)!, /not the live site/, url);
    await assert.rejects(smoke(() => {}, tmpdir(), { address: url, send: (async () => assert.fail('asked')) as typeof fetch }), /refused:/);
  }
});

test('a failure after sign-in is sent to the site as an event', async () => {
  const run = await watched(url => url.endsWith('/api/health') ? health()
    : url.includes('signInWithPassword') ? Response.json({ idToken: 'token-1', email: TEST_EMAIL, localId: 'u', refreshToken: 'r' })
    : url.endsWith('/api/recipe-events') ? new Response(null, { status: 204 })
    : new Response('', { status: 403 }));
  assert.equal(run.exit, 2, run.text);
  const reports = run.sent.filter(one => one.url === `${LIVE}/api/recipe-events`);
  assert.deepEqual(reports.map(one => [one.method, one.token, one.redirect, JSON.parse(one.body)]), [['POST', 'Bearer token-1', 'error', { action: 'smoke', outcome: 'failed', code: 'it-is-the-test-household' }]]);
  assert.match(run.text, /the site answered the failure report; not verified in Axiom/);
  // What is kept claims no more than what was said.
  assert.deepEqual(run.logged.map(entry => [entry.reported, entry.verifiedInAxiom]), [[true, false]]);
});

test('a failure report the site answers with 500 is not counted as taken', async () => {
  const run = await watched(url => url.endsWith('/api/health') ? health()
    : url.includes('signInWithPassword') ? Response.json({ idToken: 'token-1', email: TEST_EMAIL, localId: 'u', refreshToken: 'r' })
    : url.endsWith('/api/recipe-events') ? new Response(null, { status: 500 })
    : new Response('', { status: 403 }));
  assert.match(run.text, /the site did not take the failure report/);
  assert.doesNotMatch(run.text, /answered the failure report/);
  assert.deepEqual(run.logged.map(entry => [entry.reported, entry.verifiedInAxiom]), [[false, false]]);
});

test('an emulator host that is not on this machine is refused before anything is read or sent', () => {
  const base = { NEXT_PUBLIC_FIREBASE_EMULATOR: '1', JULIA_VERIFY_URL: 'http://127.0.0.1:9', JULIA_SMOKE_COMMIT: COMMIT };
  const hosts = [
    { NEXT_PUBLIC_AUTH_EMULATOR_HOST: 'emulator.example:9', NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '127.0.0.1:9' },
    { NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1:9', NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '10.0.0.5:9' },
    { NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1@emulator.example', NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '127.0.0.1:9' },
  ];
  for (const args of [[], ['--setup']]) {
    for (const host of hosts) {
      const run = command(args, { ...base, ...host, JULIA_TEST_PASSWORD: 'long-enough-password-here' });
      assert.equal(run.status, 2, run.stdout);
      assert.match(run.stdout, /refused: the emulator host .* is not on this machine/);
      assert.doesNotMatch(run.stdout, /^(ok|STOP|FAIL)/m);
    }
  }
  const emulated = { authHost: 'emulator.example:9', firestoreHost: '127.0.0.1:9' };
  assert.match(wrongTarget('http://127.0.0.1:3000', true, emulated)!, /not on this machine/);
});

test('a run against emulators never reads the stored live password', async () => {
  let read = 0;
  const stored = async () => { read += 1; return 'the-stored-live-password'; };
  await assert.rejects(password({ emulated: true, given: undefined, stored }), /needs JULIA_TEST_PASSWORD/);
  assert.equal(read, 0);
  assert.equal(await password({ emulated: true, given: 'a-local-password', stored }), 'a-local-password');
  assert.equal(await password({ emulated: false, given: undefined, stored, env: {} }), 'the-stored-live-password');
  assert.equal(read, 1);
});

test('a token is taken out of anything said or kept, and sign-in follows no redirect', async () => {
  // Put together here, so that no line of this file reads as a credential.
  const [id, refresh] = ['id', 'refresh'].map(kind => ['opaque', kind, 'value', '0001'].join('-'));
  const session = { idToken: id, email: TEST_EMAIL, localId: 'u', refreshToken: refresh };
  const run = await watched(url => {
    if (url.endsWith('/api/health')) return health();
    if (url.includes('signInWithPassword')) return Response.json(session);
    throw new Error(`went wrong holding ${refresh} and ${id}`);
  });
  assert.match(run.text, /went wrong holding \[secret\] and \[secret\]/);
  assert.doesNotMatch(run.text, /opaque-(id|refresh)-value/);
  assert.equal(run.sent.find(one => one.url.includes('signInWithPassword'))!.redirect, 'error');
});

test('a password from a shell set up for emulators is not sent to the real project', async () => {
  const stored = async () => 'the-stored-live-password';
  for (const env of [{ NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1:9' }, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:9' }]) {
    await assert.rejects(password({ emulated: false, given: 'a-local-password', stored, env }), /set up for emulators/);
  }
  assert.equal(await password({ emulated: false, given: 'a-typed-password', stored, env: {} }), 'a-typed-password');
});
