// What the pull request check asks of a card's saved runs.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';

import { LIVE, outcomeOf, recordFile, runProblems, stepsFile, stepsHash, type Change, type OwnFile, type RunRecord } from './card-run-plan.ts';
import { run } from './check-card-runs.ts';
import { parseArgs } from './live-check-plan.ts';

const STEPS = 'export default async () => {};\n';
const record = (over: Partial<RunRecord> = {}): RunRecord => ({
  card: 'JUL-9', run: 'before', site: LIVE, commit: 'aaaaaaaa', at: '2026-12-30T00:00:00Z', steps: stepsHash(STEPS), outcome: 'failed',
  seen: [{ line: 'Flour reads in grams', ok: false, picture: '~/x.png' }], failure: null, pages: [`${LIVE}/recipes/AbC123`], ...over,
});
const branch = (over: Partial<RunRecord> = {}) => record({ run: 'branch', site: 'https://preview.example', commit: 'bbbbbbbb', outcome: 'passed', ...over });

function change({ first = record() as RunRecord | null, second = branch() as RunRecord | null, later = [] as string[], files = [] as string[], card = 'JUL-9' as string | null } = {}): Change {
  const kept = new Map([[stepsFile('JUL-9'), STEPS]]);
  if (first) kept.set(recordFile('JUL-9', 'before'), JSON.stringify(first));
  if (second) kept.set(recordFile('JUL-9', 'branch'), JSON.stringify(second));
  return { card, files: ['lib/scale.ts', ...kept.keys(), ...files], read: async path => kept.get(path) ?? null, changedSince: async () => later };
}

test('a product change passes with both records, and a change nobody can notice needs none', async () => {
  assert.deepEqual(await runProblems(change()), []);
  assert.deepEqual(await runProblems(change({ later: ['scripts/card-runs/JUL-9/branch.json', 'AGENTS.md'] })), []);
  const tools = { ...change({ first: null, second: null }), files: ['scripts/live-check.ts', 'package.json', '.github/pull_request_template.md', 'lib/scale.test.ts'] };
  assert.deepEqual(await runProblems(tools), []);
});

test('pull request #851 as it was is refused at the run before the work', async () => {
  const problems = await runProblems({ card: 'JUL-506', files: ['lib/scale.test.ts', 'lib/scale.ts'], read: async () => null, changedSince: async () => [] });
  assert.match(problems[0], /^No record of the card’s real case on the live site before the work/);
  assert.equal(problems.length, 2);
});

test('only the saved records satisfy the check', async () => {
  const refused: [Parameters<typeof change>[0], RegExp][] = [
    [{ card: null }, /names a card/],
    [{ first: null }, /before the work/],
    [{ second: null }, /the same run on this change/],
    [{ first: record({ outcome: 'passed' }) }, /fault stayed hidden/],
    [{ first: record({ outcome: 'broke', failure: 'timeout' }) }, /could not be made \(timeout\)/],
    [{ first: record({ site: 'https://preview.example' }) }, /not the live site/],
    [{ first: record({ card: 'JUL-8' }) }, /not a saved before run of JUL-9/],
    [{ second: branch({ outcome: 'failed' }) }, /did not pass/],
    [{ second: branch({ pages: ['https://preview.example/recipes/smoke-seed-soup'] }) }, /practice recipe/],
    [{ second: branch({ steps: stepsHash('other steps') }) }, /not made with/],
    [{ later: ['app/recipes/recipe-view.tsx'] }, /own app files changed after the run on bbbbbbbb \(app\/recipes\/recipe-view\.tsx\)/],
  ];
  for (const [over, expected] of refused) assert.match((await runProblems(change(over))).join('\n'), expected);
  assert.deepEqual(await runProblems(change({ first: record({ outcome: 'passed', answered: 'Fix the wording case.' }) })), []);
  // A record that an earlier pull request left on main is not this one's.
  const stale = { ...change(), files: ['lib/scale.ts'] };
  assert.equal((await runProblems(stale)).length, 2);
});

test('a run with nothing seen, or stopped by an error, shows nothing either way', () => {
  const seen = [{ line: 'a', ok: true, picture: 'p' }];
  assert.deepEqual([outcomeOf([], null), outcomeOf(seen, 'boom'), outcomeOf(seen, null), outcomeOf([{ ...seen[0], ok: false }], null)], ['broke', 'broke', 'passed', 'failed']);
});

let folder: string;
before(async () => { folder = await mkdtemp(join(tmpdir(), 'card-runs-test-')); });
after(() => rm(folder, { recursive: true, force: true }));

/**
 * The check as CI runs it, on a pull request whose run was saved at bbbbbbbb and whose head is cccccccc.
 * `atRun` and `atHead` are what GitHub says the pull request itself changes at each, against main then
 * (merge base m1) and main now; `main` is what arrived from main between the two.
 */
async function check({ atRun = [] as OwnFile[], atHead = [] as OwnFile[], main = [] as OwnFile[], user = 'User' } = {}) {
  const event = join(folder, 'event.json');
  await writeFile(event, '{"pull_request":{"number":7}}');
  for (const [name, value] of [[stepsFile('JUL-9'), STEPS], [recordFile('JUL-9', 'before'), JSON.stringify(record())], [recordFile('JUL-9', 'branch'), JSON.stringify(branch())]]) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), value);
  }
  const answers: [RegExp, unknown][] = [
    [/\/compare\/main\.\.\.bbbbbbbb$/, { merge_base_commit: { sha: 'm1' }, files: atRun }],
    [/\/compare\/main\.\.\.cccccccc$/, { merge_base_commit: { sha: main.length ? 'm2' : 'm1' }, files: atHead }],
    [/\/compare\/m1\.\.\.m2$/, { files: main }],
    [/\/files\?/, ['lib/scale.ts', recordFile('JUL-9', 'before'), recordFile('JUL-9', 'branch')].map(filename => ({ filename }))],
    [/\/pulls\/7$/, { title: 'fix: grams (JUL-9)', user: { type: user }, head: { ref: 'x', sha: 'cccccccc' }, base: { ref: 'main' } }],
  ];
  const said: string[] = [];
  const code = await run({
    env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: 'o/r' } as unknown as NodeJS.ProcessEnv,
    root: folder,
    say: line => said.push(line),
    fetchImpl: (async (url: string) => {
      const answer = answers.find(([address]) => address.test(url));
      return answer ? Response.json(answer[1]) : new Response(null, { status: 404 });
    }) as typeof fetch,
  });
  return { code, said: said.join('\n') };
}

const file = (filename: string, sha: string, patch?: string, status = 'modified'): OwnFile => ({ filename, sha, patch, status });
const scale = file('lib/scale.ts', 's1', '@@ -1,3 +1,3 @@\n a\n-cups\n+grams\n b');

test('CI reads the pull request from GitHub and the records from the checkout; a bot is exempt', async () => {
  const app = file('app/page.tsx', 'p1', '@@ -1 +1 @@\n-a\n+b');
  const codes = [
    await check({ atRun: [scale], atHead: [scale, file('README.md', 'r1')] }),
    await check({ atRun: [scale], atHead: [scale, app] }),
    await check({ atRun: [scale], atHead: [scale, app], user: 'Bot' }),
  ].map(one => one.code);
  assert.deepEqual(codes, [0, 1, 0]);
});

test('other cards’ work arriving from main after a run passes, also in a file the pull request changes', async () => {
  // Main added lines above the pull request's own in lib/scale.ts, and changed a file of its own.
  const moved = file('lib/scale.ts', 's2', '@@ -9,3 +9,3 @@\n z\n-cups\n+grams\n b');
  const main = [file('lib/scale.ts', 'm'), file('app/settings/voice/page.tsx', 'v')];
  assert.deepEqual(await check({ atRun: [scale], atHead: [moved], main }), { code: 0, said: 'Card runs: complete.' });
});

test('the pull request’s own later app change is refused and named, with main merged in or not', async () => {
  const main = [file('lib/scale.ts', 'm'), file('app/settings/voice/page.tsx', 'v')];
  const list = file('lib/shopping/list.ts', 'l1', '@@ -1 +1 @@\n-a\n+b');
  const further = file('lib/scale.ts', 's3', '@@ -1,3 +1,3 @@\n a\n-cups\n+ounces\n b');
  const refused = async (given: Parameters<typeof check>[0], named: string) => {
    const { code, said } = await check(given);
    assert.equal(code, 1);
    assert.ok(said.includes(`This pull request’s own app files changed after the run on bbbbbbbb (${named}).`), said);
  };
  await refused({ atRun: [scale], atHead: [further, list], main }, 'lib/scale.ts, lib/shopping/list.ts');
  // Taken back out of the pull request.
  await refused({ atRun: [scale, list], atHead: [scale] }, 'lib/shopping/list.ts');
  // A line moved within a file main left alone reads the same line by line; the file itself does not.
  await refused({ atRun: [list], atHead: [{ ...list, sha: 'l2' }], main: [file('app/settings/voice/page.tsx', 'v')] }, 'lib/shopping/list.ts');
  // A picture has no lines to compare.
  await refused({ atRun: [file('public/a.png', 'i1')], atHead: [file('public/a.png', 'i2')], main }, 'public/a.png');
});

test('live-check takes a card instead of links, on the live site or on the change', () => {
  assert.deepEqual(parseArgs(['--card', 'jul-9', '--before']), { cleanup: false, links: [], button: [], from: 'origin/main', card: 'JUL-9', live: 'before' });
  assert.deepEqual(parseArgs(['--card', 'JUL-9', '--from', 'HEAD']), { cleanup: false, links: [], button: [], from: 'HEAD', card: 'JUL-9' });
  for (const args of [['--card', 'JUL-9'], ['--card', 'JUL-9', '--after', '--from', 'HEAD'], ['--card', 'JUL-9', '--after', '--answered', 'x'], ['--card', 'JUL-9', '--before', 'https://a.example'], ['--before', 'https://a.example']]) {
    assert.throws(() => parseArgs(args), /usage/, args.join(' '));
  }
});
