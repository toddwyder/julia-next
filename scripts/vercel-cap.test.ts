// The counting and the exit codes of `pnpm vercel-cap`, on plain lists of deployments.
// Reading the real list is proven by running `pnpm vercel-cap`; no test stands in for the service.
import assert from 'node:assert/strict';
import test from 'node:test';

import { report, type Deployment } from './vercel-cap.ts';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const HOUR = 3_600_000;

const made = (hoursAgo: number, branch = 'main', extra: Partial<Deployment> = {}): Deployment =>
  ({ created: NOW - hoursAgo * HOUR, state: 'READY', meta: { githubCommitRef: branch }, ...extra });
const many = (count: number, hoursAgo = 1) => Array.from({ length: count }, () => made(hoursAgo));
const run = async (list: Deployment[], now: number) => report(list, now);

test('counts only the last 24 hours and says when a slot frees and who used them', async () => {
  const list = [made(1, 'preview/a'), made(2, 'preview/a'), made(23, 'main'), made(24), made(30)];
  assert.deepEqual(await run(list, NOW), {
    code: 0,
    line: 'Vercel deployments in the last 24 hours: 3 of 100; next slot frees 2026-12-27 13:00 UTC; most used by preview/a (2), main (1)',
  });
});

test('says no more than the count when there is nothing in the window', async () => {
  assert.deepEqual(await run([made(25)], NOW), {
    code: 0,
    line: 'Vercel deployments in the last 24 hours: 0 of 100',
  });
});

test('past the limit, a slot frees only when the count can drop under it', async () => {
  const list = [made(23), made(22), ...many(99)];
  assert.match((await run(list, NOW)).line, /: 101 of 100; next slot frees 2026-12-27 14:00 UTC;/);
});

test('the exit code follows the count', async () => {
  for (const [count, code, words] of [
    [69, 0, /\(69\)$/], [70, 3, /; getting close$/], [89, 3, /; getting close$/],
    [90, 4, /; nearly full, stop pushing to builder branches$/],
  ] as const) {
    const said = await run(many(count), NOW);
    assert.equal(said.code, code, `${count}`);
    assert.match(said.line, words);
  }
});

test('a refusal among the last 5 deployments ends 4', async () => {
  for (const refusal of [
    { errorCode: 'api-deployments-free-per-day' },
    { state: 'ERROR', errorMessage: 'Deployment rate limited' },
  ]) {
    const said = await run([made(1), made(2), made(3), made(4), made(5, 'main', refusal)], NOW);
    assert.equal(said.code, 4);
    assert.match(said.line, /refused a recent deployment/);
  }
});

test('an ordinary build failure, or a refusal older than the last 5, does not', async () => {
  const failed = made(1, 'main', { state: 'ERROR', errorMessage: 'Command "pnpm build" exited with 1' });
  const old = made(9, 'main', { errorCode: 'api-deployments-free-per-day' });
  assert.equal((await run([failed, made(2), made(3), made(4), made(5), old], NOW)).code, 0);
});

