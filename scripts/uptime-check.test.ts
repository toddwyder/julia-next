// `pnpm uptime` against a fetch written here. Nothing touches a network: the run against the
// real site is the command itself.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { run } from './uptime-check.ts';

const SITE = 'https://julia.test';
type Answers = Partial<Record<'/' | '/api/health' | '/api/recipe-events', Response | Error>>;

const healthy = () => ({
  '/': new Response('<html><head><title>Julia</title></head></html>'),
  '/api/health': Response.json({ status: 'ok', commit: 'abc' }),
  '/api/recipe-events': new Response(null, { status: 401 }),
});

async function watcher(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'uptime-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const stateFile = join(directory, 'state.json');
  const sent: { path: string; init: RequestInit }[] = [];
  return {
    directory,
    stateFile,
    sent,
    async check(minute: number, answers: Answers = {}, verbose = false, file = stateFile) {
      const said: string[] = [];
      const warned: string[] = [];
      const all: Answers = { ...healthy(), ...answers };
      const code = await run({
        site: SITE, stateFile: file, verbose,
        now: () => new Date(Date.UTC(2026, 0, 1, 12, minute)),
        say: line => said.push(line),
        warn: line => warned.push(line),
        fetch: async (input, init) => {
          const path = new URL(String(input)).pathname as keyof Answers;
          sent.push({ path, init: init! });
          const answer = all[path]!;
          if (answer instanceof Error) throw answer;
          return answer;
        },
      });
      return warned.length ? { code, said, warned } : { code, said };
    },
  };
}

test('a healthy site that was healthy says nothing', async t => {
  const { check } = await watcher(t);
  assert.deepEqual(await check(0), { code: 0, said: [] });
  assert.deepEqual(await check(5), { code: 0, said: [] });
});

test('an outage is said once, keeps failing, and its end is said once', async t => {
  const { check } = await watcher(t);
  const broken = () => ({ '/': new Response('no', { status: 503 }) });
  assert.deepEqual(await check(0, broken()), { code: 1, said: ['DOWN since 2026-01-01T12:00:00.000Z: / answered HTTP 503'] });
  assert.deepEqual(await check(5, broken()), { code: 1, said: [] });
  assert.deepEqual(await check(10), { code: 0, said: ['recovered at 2026-01-01T12:10:00.000Z: was down since 2026-01-01T12:00:00.000Z (/ answered HTTP 503)'] });
  assert.deepEqual(await check(15), { code: 0, said: [] });
});

test('by hand, a continuing outage still gives its reason', async t => {
  const { check } = await watcher(t);
  await check(0, { '/': new Response('no', { status: 500 }) });
  assert.deepEqual(await check(5, { '/': new Response('no', { status: 502 }) }, true),
    { code: 1, said: ['still DOWN since 2026-01-01T12:00:00.000Z: / answered HTTP 502'] });
});

const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
for (const [name, answers, reason] of [
  ['a slow answer', { '/api/health': timeout }, '/api/health did not answer within 10s'],
  ['no connection', { '/': new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND\njulia.test') }) }, '/ could not be reached: getaddrinfo ENOTFOUND julia.test'],
  ['another page at /', { '/': new Response('<title>Deployment not found</title>') }, '/ answered with the wrong content'],
  ['a health answer that is not ok', { '/api/health': Response.json({ status: 'no' }) }, '/api/health answered with the wrong content'],
  ['a health answer that is not JSON', { '/api/health': new Response('<html>') }, '/api/health answered with the wrong content'],
  ['an events route that is gone', { '/api/recipe-events': new Response(null, { status: 404 }) }, '/api/recipe-events answered HTTP 404'],
] as const) {
  test(`${name} is down, in one line`, async t => {
    const { check } = await watcher(t);
    assert.deepEqual(await check(0, answers), { code: 1, said: [`DOWN since 2026-01-01T12:00:00.000Z: ${reason}`] });
  });
}

test('a state file that cannot be understood is replaced', async t => {
  const { check, stateFile } = await watcher(t);
  await writeFile(stateFile, '{"down":');
  assert.equal((await check(0, { '/': new Response('', { status: 503 }) })).said.length, 1);
  assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).down.since, '2026-01-01T12:00:00.000Z');
});

test('each request is GET or POST as listed, follows no redirect, and gives up after 10s', async t => {
  const { check, sent } = await watcher(t);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const made: { ms: number; signal: AbortSignal }[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const signal = timeout(ms);
    made.push({ ms, signal });
    return signal;
  });
  await check(0);
  assert.deepEqual(sent.map(({ path, init }) => [init.method, path, init.redirect]), [
    ['GET', '/', 'manual'],
    ['GET', '/api/health', 'manual'],
    ['POST', '/api/recipe-events', 'manual'],
  ]);
  assert.deepEqual(made.map(({ ms }) => ms), [10_000, 10_000, 10_000]);
  sent.forEach(({ init }, index) => assert.equal(init.signal, made[index].signal));
});

for (const [path, status] of [['/', 302], ['/api/health', 302], ['/api/recipe-events', 307], ['/api/recipe-events', 308]] as const) {
  test(`a ${status} from ${path} is down`, async t => {
    const { check } = await watcher(t);
    const moved = new Response(null, { status, headers: { location: '/sign-in' } });
    assert.deepEqual(await check(0, { [path]: moved }), { code: 1, said: [`DOWN since 2026-01-01T12:00:00.000Z: ${path} answered HTTP ${status}`] });
  });
}

test('a body that never ends is dropped where only the status counts', { timeout: 2000 }, async t => {
  const { check } = await watcher(t);
  let cancelled = 0;
  const endless = (status: number) => new Response(new ReadableStream({
    pull: () => new Promise<void>(() => {}),
    cancel: () => { cancelled += 1; },
  }), { status });
  assert.deepEqual(await check(0, { '/api/recipe-events': endless(401) }), { code: 0, said: [] });
  assert.deepEqual(await check(5, { '/': endless(503) }), { code: 1, said: ['DOWN since 2026-01-01T12:05:00.000Z: / answered HTTP 503'] });
  assert.equal(cancelled, 2);
});

for (const wrong of ['null', '[]', '{"down":{}}', '{"down":true}', '{"down":{"since":"yesterday","reason":"x"}}', '{"down":{"since":"2026-01-01T12:00:00.000Z"}}']) {
  test(`a state file holding ${wrong} counts as no state`, async t => {
    const { check, stateFile } = await watcher(t);
    await writeFile(stateFile, wrong);
    assert.deepEqual(await check(0), { code: 0, said: [] });
    assert.deepEqual(await check(5, { '/': new Response('', { status: 503 }) }), { code: 1, said: ['DOWN since 2026-01-01T12:05:00.000Z: / answered HTTP 503'] });
  });
}

const down = () => ({ '/': new Response('', { status: 503 }) });

test('a state file that cannot be read or written does not hide the result', async t => {
  const { check, stateFile, directory } = await watcher(t);
  await mkdir(stateFile);
  assert.deepEqual(await check(0), { code: 0, said: [] });
  const { code, said, warned } = await check(5, down());
  assert.deepEqual([code, said, warned?.length], [1, [], 1]);
  assert.match(warned![0], /^DOWN since 2026-01-01T12:05:00\.000Z: \/ answered HTTP 503 \(state not saved: .+\)$/);
  assert.deepEqual(await readdir(directory), ['state.json']);
});

test('a recovery that cannot be saved is still said, on stderr', { skip: process.getuid?.() === 0 }, async t => {
  const { check, directory } = await watcher(t);
  await check(0, down());
  await chmod(directory, 0o500);
  const { code, said, warned } = await check(5).finally(() => chmod(directory, 0o700));
  assert.deepEqual([code, said, warned?.length], [0, [], 1]);
  assert.match(warned![0], /^recovered at 2026-01-01T12:05:00\.000Z: .+ \(state not saved: .+\)$/);
});
