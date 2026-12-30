// What the pull request check asks of a card's saved runs.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';

import { LIVE, outcomeOf, recordFile, runProblems, stepsFile, stepsHash, type Change, type RunRecord } from './card-run-plan.ts';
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
    [{ later: ['app/recipes/recipe-view.tsx'] }, /The app changed after the run on bbbbbbbb \(app\/recipes\/recipe-view\.tsx\)/],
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

test('CI reads the pull request from GitHub and the records from the checkout; a bot is exempt', async () => {
  const event = join(folder, 'event.json');
  await writeFile(event, '{"pull_request":{"number":7}}');
  for (const [name, value] of [[stepsFile('JUL-9'), STEPS], [recordFile('JUL-9', 'before'), JSON.stringify(record())], [recordFile('JUL-9', 'branch'), JSON.stringify(branch())]]) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), value);
  }
  const check = (user: string, since: string) => {
    const asked: string[] = [];
    return run({
      env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: 'o/r' } as unknown as NodeJS.ProcessEnv,
      root: folder,
      say: line => asked.push(line),
      fetchImpl: (async (url: string) => Response.json(
        url.includes('/compare/') ? { files: [{ filename: since }] }
          : url.includes('/files') ? ['lib/scale.ts', recordFile('JUL-9', 'before'), recordFile('JUL-9', 'branch')].map(filename => ({ filename }))
            : { title: 'fix: grams (JUL-9)', user: { type: user }, head: { ref: 'x', sha: 'cccccccc' } },
      )) as typeof fetch,
    });
  };
  assert.deepEqual([await check('User', 'README.md'), await check('User', 'app/page.tsx'), await check('Bot', 'app/page.tsx')], [0, 1, 0]);
});

test('live-check takes a card instead of links, on the live site or on the change', () => {
  assert.deepEqual(parseArgs(['--card', 'jul-9', '--before']), { cleanup: false, links: [], button: [], from: 'origin/main', card: 'JUL-9', live: 'before' });
  assert.deepEqual(parseArgs(['--card', 'JUL-9', '--from', 'HEAD']), { cleanup: false, links: [], button: [], from: 'HEAD', card: 'JUL-9' });
  for (const args of [['--card', 'JUL-9'], ['--card', 'JUL-9', '--after', '--from', 'HEAD'], ['--card', 'JUL-9', '--after', '--answered', 'x'], ['--card', 'JUL-9', '--before', 'https://a.example'], ['--before', 'https://a.example']]) {
    assert.throws(() => parseArgs(args), /usage/, args.join(' '));
  }
});
