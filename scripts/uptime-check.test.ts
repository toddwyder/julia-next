// `pnpm uptime` against a fetch written here. Nothing touches a network: the run against the
// real site is the command itself.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  return {
    stateFile,
    async check(minute: number, answers: Answers = {}, verbose = false) {
      const said: string[] = [];
      const all: Answers = { ...healthy(), ...answers };
      const code = await run({
        site: SITE, stateFile, verbose,
        now: () => new Date(Date.UTC(2026, 0, 1, 12, minute)),
        say: line => said.push(line),
        fetch: async input => {
          const answer = all[new URL(String(input)).pathname as keyof Answers]!;
          if (answer instanceof Error) throw answer;
          return answer;
        },
      });
      return { code, said };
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
