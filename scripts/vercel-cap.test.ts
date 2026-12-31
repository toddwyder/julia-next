// The counting and the exit codes of `pnpm vercel-cap`, on plain lists of deployments.
// Reading the real list is proven by running `pnpm vercel-cap`; no test stands in for the service.
import assert from 'node:assert/strict';
import test from 'node:test';

import { report, run as capRun, type Deployment, type Vercel } from './vercel-cap.ts';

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
    line: 'Vercel deployments in the last 24 hours: 3 of 100; next slot frees 2026-12-27 13:00 UTC; by project unknown project (3); most used by preview/a (2), main (1)',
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
    [69, 0, /\(69\)$/],
    [70, 3, /; getting close, cut disposable previews; releases and rollbacks of the real Julia are always allowed$/],
    [89, 3, /; getting close, cut disposable previews;/],
    [90, 4, /; nearly full, pause previews and builder branches; releases and rollbacks of the real Julia are always allowed$/],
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

test('a refusal more than 24 hours old does not, however few came after it', async () => {
  const said = await run([made(1), made(30, 'main', { errorCode: 'api-deployments-free-per-day' })], NOW);
  assert.equal(said.code, 0);
  assert.doesNotMatch(said.line, /refused/);
});

test('an ordinary build failure, or a refusal older than the last 5, does not', async () => {
  const failed = made(1, 'main', { state: 'ERROR', errorMessage: 'Command "pnpm build" exited with 1' });
  const old = made(9, 'main', { errorCode: 'api-deployments-free-per-day' });
  assert.equal((await run([failed, made(2), made(3), made(4), made(5), old], NOW)).code, 0);
});


/** An account as Vercel lists it: newest first, in pages, one project only when the URL asks. */
function account(list: (Deployment & { projectId: string })[], pageSize: number, recorded: number[] = []): Vercel {
  return {
    github: async page => recorded.toSorted((a, b) => b - a).slice((page - 1) * 100, page * 100)
      .map(at => ({ created_at: new Date(at).toISOString(), creator: { login: 'vercel[bot]' } })),
    token: async () => 'token',
    get: async url => {
      const asked = new URL(url).searchParams;
      const only = asked.get('projectId');
      const found = list
        .filter(one => (!only || one.projectId === only) && one.created <= Number(asked.get('until') ?? NOW))
        .sort((a, b) => b.created - a.created);
      return Response.json({ deployments: found.slice(0, pageSize), pagination: { next: found[pageSize]?.created ?? null } });
    },
  };
}

test('counts every project of the account, over several pages, and the total decides', async () => {
  const of = (name: string, projectId: string, count: number, from: number) => Array.from({ length: count },
    (_, index) => ({ ...made(from + index / 10), name, projectId }));
  const list = [...of('julia-next', 'prj_aLufIsVzqwHdoEbjY4SIY6RGAvsX', 50, 1), ...of('julia-test', 'prj_test', 40, 1.05)];
  const said = await capRun(account(list, 30), NOW);
  assert.match(said.line, /: 90 of 100;.*; by project julia-next \(50\), julia-test \(40\);/);
  assert.equal(said.code, 4);
});

test('an unreadable Vercel ends 2 and is reported, and a report that fails changes nothing', async () => {
  let reported = 0;
  const down: Vercel = {
    token: async () => 'token',
    github: async () => [],
    get: async () => { throw new Error('api.vercel.com/v6/deployments answered 403'); },
    unreadable: async stage => { assert.equal(stage, 'vercel-cap'); reported += 1; },
  };
  const answer = { line: 'Could not read Vercel: api.vercel.com/v6/deployments answered 403', code: 2 };
  assert.deepEqual(await capRun(down, NOW), answer);
  assert.equal(reported, 1);
  assert.deepEqual(await capRun({ ...down, unreadable: async () => { throw new Error('no Axiom'); } }, NOW), answer);
});

const listed = (count: number) => account(Array.from({ length: count }, () => ({ ...made(1), name: 'julia-next', projectId: 'p' })), 100);

test('the larger of Vercel and GitHub decides, and both are printed', async () => {
  // 120 records over two pages, 20 of them older than the window.
  const recorded = [...Array.from({ length: 100 }, () => NOW - 2 * HOUR), ...Array.from({ length: 20 }, () => NOW - 30 * HOUR)];
  const said = await capRun({ ...listed(37), github: account([], 100, recorded).github }, NOW);
  assert.match(said.line, /: 100 of 100; Vercel lists 37, GitHub records 100 \(difference 63\), using 100; next slot frees 2026-12-28 10:00 UTC; by project julia-next \(37\);/);
  assert.equal(said.code, 4);

  const fewer = await capRun({ ...listed(70), github: account([], 100, recorded.slice(0, 5)).github }, NOW);
  assert.match(fewer.line, /: 70 of 100; Vercel lists 70, GitHub records 5 \(difference 65\), using 70;/);
  assert.equal(fewer.code, 3);
});

test('only what Vercel recorded on GitHub counts', async () => {
  const other = { created_at: new Date(NOW - HOUR).toISOString(), creator: { login: 'someone' } };
  const said = await capRun({ ...listed(1), github: async () => [other, other] }, NOW);
  assert.match(said.line, /Vercel lists 1, GitHub records 0 /);
});

test('when GitHub cannot be read, Vercel\u2019s count is used, said and reported', async () => {
  const stages: string[] = [];
  const said = await capRun({
    ...listed(90),
    github: async () => { throw new Error('gh: HTTP 502'); },
    unreadable: async stage => { stages.push(stage); },
  }, NOW);
  assert.match(said.line, /: 90 of 100; GitHub could not be read \(gh: HTTP 502\), using Vercel's 90;/);
  assert.equal(said.code, 4);
  assert.equal(said.partial, true);
  assert.deepEqual(stages, ['vercel-cap-github']);
});
