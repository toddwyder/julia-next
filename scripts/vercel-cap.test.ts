// `pnpm vercel-cap` against a Vercel written here. Nothing touches a network or 1Password.
import assert from 'node:assert/strict';
import test from 'node:test';

import { run, type Deployment, type Vercel } from './vercel-cap.ts';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const HOUR = 3_600_000;

const made = (hoursAgo: number, branch = 'main', extra: Partial<Deployment> = {}): Deployment =>
  ({ created: NOW - hoursAgo * HOUR, state: 'READY', meta: { githubCommitRef: branch }, ...extra });
const many = (count: number, hoursAgo = 1) => Array.from({ length: count }, () => made(hoursAgo));

/** Answers 100 at a time, newest first, with Vercel's `until` cursor. */
function fake(deployments: Deployment[]) {
  const asked: URL[] = [];
  const vercel: Vercel = {
    token: async () => 'token',
    get: async url => {
      const at = new URL(url);
      asked.push(at);
      const until = Number(at.searchParams.get('until') ?? Infinity);
      const left = deployments.toSorted((a, b) => b.created - a.created).filter(one => one.created < until);
      const page = left.slice(0, 100);
      return Response.json({ deployments: page, pagination: { next: left.length > 100 ? page.at(-1)!.created : null } });
    },
  };
  return { vercel, asked };
}

test('counts only the last 24 hours and says when a slot frees and who used them', async () => {
  const { vercel } = fake([made(1, 'preview/a'), made(2, 'preview/a'), made(23, 'main'), made(24), made(30)]);
  assert.deepEqual(await run(vercel, NOW), {
    code: 0,
    line: 'Vercel deployments in the last 24 hours: 3 of 100; next slot frees 2026-12-27 13:00 UTC; most used by preview/a (2), main (1)',
  });
});

test('says no more than the count when there is nothing in the window', async () => {
  assert.deepEqual(await run(fake([made(25)]).vercel, NOW), {
    code: 0,
    line: 'Vercel deployments in the last 24 hours: 0 of 100',
  });
});

test('past the limit, a slot frees only when the count can drop under it', async () => {
  const { vercel } = fake([made(23), made(22), ...many(99)]);
  assert.match((await run(vercel, NOW)).line, /: 101 of 100; next slot frees 2026-12-27 14:00 UTC;/);
});

test('reads further pages with the until cursor, and stops once past the window', async () => {
  const spread = Array.from({ length: 150 }, (_, index) => made(1 + index / 100));
  const older = Array.from({ length: 300 }, (_, index) => made(30 + index));
  const { vercel, asked } = fake([...spread, ...older]);
  assert.match((await run(vercel, NOW)).line, /: 150 of 100;/);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].searchParams.get('until'), String(spread[99].created));
});

test('the exit code follows the count', async () => {
  for (const [count, code, words] of [
    [69, 0, /\(69\)$/], [70, 3, /; getting close$/], [89, 3, /; getting close$/],
    [90, 4, /; nearly full, stop pushing to builder branches$/],
  ] as const) {
    const said = await run(fake(many(count)).vercel, NOW);
    assert.equal(said.code, code, `${count}`);
    assert.match(said.line, words);
  }
});

test('a refusal among the last 5 deployments ends 4', async () => {
  for (const refusal of [
    { errorCode: 'api-deployments-free-per-day' },
    { state: 'ERROR', errorMessage: 'Deployment rate limited' },
  ]) {
    const said = await run(fake([made(1), made(2), made(3), made(4), made(5, 'main', refusal)]).vercel, NOW);
    assert.equal(said.code, 4);
    assert.match(said.line, /refused a recent deployment/);
  }
});

test('an ordinary build failure, or a refusal older than the last 5, does not', async () => {
  const failed = made(1, 'main', { state: 'ERROR', errorMessage: 'Command "pnpm build" exited with 1' });
  const old = made(9, 'main', { errorCode: 'api-deployments-free-per-day' });
  assert.equal((await run(fake([failed, made(2), made(3), made(4), made(5), old]).vercel, NOW)).code, 0);
});

test('ends 2 when Vercel cannot be read', async () => {
  const token = async () => 'token';
  const broken: Vercel[] = [
    { token: async () => { throw new Error('op is not signed in'); }, get: fake([]).vercel.get },
    { token, get: async () => { throw new Error('api.vercel.com/v6/deployments answered 403'); } },
    { token, get: async () => Response.json({ error: { message: 'no' } }) },
    { token, get: async () => new Response('<html>') },
    { token, get: async () => Response.json({ deployments: [], pagination: { next: 1 } }) },
  ];
  for (const vercel of broken) {
    const said = await run(vercel, NOW);
    assert.equal(said.code, 2);
    assert.match(said.line, /^Could not read Vercel: /);
  }
});
