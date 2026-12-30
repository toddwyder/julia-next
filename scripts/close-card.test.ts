// One test for each done item the gate and the pull request check hold.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { run as checkProof } from './check-proof.ts';
import { LIVE, run, type Card, type Deps, type PullRequest } from './close-card.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { stepsHash, type RunRecord } from './card-run-plan.ts';
import type { Commit, Push } from './proof-plan.ts';
import { OWNER, PRODUCT, type CardComment } from './uat-plan.ts';

let folder: string;
let shot: string;
let observed: string;
let tests: string;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'close-card-test-'));
  [shot, observed, tests] = ['shot.png', 'observe.txt', 'tests.txt'].map(name => join(folder, name));
  await writeFile(shot, Buffer.from('89504e470d0a1a0a', 'hex'));
  await writeFile(observed, `Axiom ${AXIOM_DATASET}: events in the last 1h\nnone\n`);
  await writeFile(tests, 'ok 1 - keeps the recipe\npass 1016\n');
});
after(() => rm(folder, { recursive: true, force: true }));

const body = (evidence = `- ${shot} ${LIVE}/recipes c9eb0511\n- ${observed}`) =>
  `## Proof\n### Real action\nPressed Keep in Chrome.\n### Evidence\n${evidence}\n### Why this proves it is done\nThe recipe is listed.\n### Not proven\nSafari.\n`;
const comment = (text: string, hour = 5) => ({ createdAt: `2026-12-28T0${hour}:00:00Z`, body: text });
const productReview = (answer = 'Yes, shot.png shows the recipe listed.', real = 'Yes') =>
  comment(`## Proof review\n### Line by line\n- 1: ${answer}\n### Are these real recipes?\n${real}\n### Fixes within the approved sentence\nNone\n### Suggestions for Todd\nNone`);
const review = (fixes = 'None') => comment(`## Proof review\n### Fixes within the approved sentence\n${fixes}\n### Suggestions for Todd\n- A dark screenshot too.`);

function world(over: Partial<PullRequest> = {}, { card = { state: 'started', labels: [] as string[], comments: [] as CardComment[] }, completed = [] as string[], pushed = { pushes: [] as Push[], commits: [] as Commit[] } } = {}) {
  const said: string[] = [];
  const posted: string[] = [];
  const moves: string[] = [];
  const found: Card = { id: 'id', title: 'gate', description: '## Done list\n1. Pressing Keep lists the recipe.', ...card, states: [{ id: 'doing', type: 'started', name: 'Implementation' }, { id: 'done', type: 'completed', name: 'Complete' }] };
  const deps: Deps = {
    pulls: async () => [{ number: 900, title: 'gate (JUL-507)', url: 'https://github.example/pull/900', headRefName: 'x', mergedAt: '2026-12-28T06:00:00Z', mergeCommit: { oid: 'abc' }, body: body(), comments: [review()], ...over }],
    pushes: async () => pushed,
    deployed: async () => true,
    cardRun: async () => null,
    linear: async () => ({ card: async () => found, completedSince: async () => completed, inState: async () => [], comment: async (_, text) => { posted.push(text); }, move: async (_, state) => { moves.push(state); } }),
    say: line => said.push(line),
  };
  return { deps, posted, moves, text: () => said.join('\n') };
}

test('item 1: a pull request without a complete Proof section fails the check, and one with it passes', async () => {
  const event = join(folder, 'event.json');
  await writeFile(event, '{"pull_request":{"number":7}}');
  const check = (description: string) => checkProof({
    env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event } as unknown as NodeJS.ProcessEnv,
    fetchImpl: (async () => Response.json({ body: description })) as typeof fetch,
    say: () => {},
  });
  assert.deepEqual([await check('Just words.'), await check(body().replace('Safari.', '<!-- todo -->')), await check(body())], [1, 1, 0]);
});

test('item 2: only the deployed site and pnpm observe close a card, which then gets the evidence', async () => {
  for (const evidence of [`- ${tests}`, `- ${shot} http://localhost:3000/recipes c9eb0511\n- ${observed}`, `- ${shot} ${LIVE}/recipes c9eb0511`, '- https://github.com/o/r/actions/runs/1']) {
    const refused = world({ body: body(evidence) });
    assert.equal(await run(['JUL-507'], refused.deps), 1, evidence);
    assert.deepEqual([refused.posted, refused.moves], [[], []]);
  }
  const closed = world();
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  assert.deepEqual(closed.moves, ['done']);
  assert.match(closed.posted[0], /The recipe is listed[\s\S]*recipes c9eb0511/);
  assert.ok(closed.text().includes(closed.posted[0]));
});

test('item 3: the audit lists a Complete card with no evidence comment', async () => {
  const bare = world({}, { card: { state: 'completed', labels: [], comments: [{ body: 'Looks done.', createdAt: '2026-12-28T05:00:00Z', userId: OWNER }] }, completed: ['JUL-9'] });
  assert.equal(await run(['--audit'], bare.deps), 1);
  assert.match(bare.text(), /NO EVIDENCE {2}JUL-9/);
  assert.deepEqual(bare.moves, []);
});

test('item 6: only fixes within the sentence block, and three fix pushes need a design review', async () => {
  const closes = async (comments: PullRequest['comments'], fixes = 0) => {
    const commits = Array.from({ length: fixes }, (_, at) => ({ sha: `c${at}`, parents: [`c${at - 1}`] }));
    const pushes = commits.map((commit, at) => ({ sha: commit.sha, at: `2026-12-28T0${6 + at}:00:00Z` }));
    return run(['JUL-507', '--check'], world({ comments }, { pushed: { pushes, commits } }).deps);
  };
  assert.equal(await closes([review()]), 0);
  assert.equal(await closes([review('- Keep does not store the recipe.')]), 1);
  assert.deepEqual([await closes([review()], 2), await closes([review()], 3)], [0, 1]);
  assert.equal(await closes([review(), comment('## Design review\nThe gate stays.', 9)], 3), 0);
});

test('a Julia product card closes only after the UAT steps and then a pass from Todd', async () => {
  const said = (body: string, hour: number, userId = OWNER) => ({ body, createdAt: `2026-12-28T0${hour}:00:00Z`, userId });
  const steps = said('## UAT steps\n1. Open the list. Then comment "UAT passed".', 2);
  const shown = { body: body().replace('### Not proven', `### Done list\n- 1: ${shot}\n### Not proven`), comments: [productReview()] };
  const close = async (comments: CardComment[], labels = [PRODUCT]) => {
    const card = world(shown, { card: { state: 'started', labels, comments } });
    return { code: await run(['JUL-507'], card.deps), moves: card.moves, text: card.text() };
  };
  for (const [comments, missing] of [
    [[], /"## UAT steps".*"UAT passed"/],
    [[said('UAT passed', 3)], /"## UAT steps"/],
    [[steps], /Missing: a comment from Todd saying "UAT passed"/],
    [[said('UAT passed', 1), steps], /from Todd saying "UAT passed"/],
    [[steps, said('UAT passed', 3, 'someone-else')], /from Todd saying "UAT passed"/],
    // The "Julia controller" app writes as itself.
    [[steps, said('UAT passed', 3, 'julia-controller-app')], /from Todd saying "UAT passed"/],
    [[steps, { ...said('UAT passed', 3), userId: null }], /from Todd saying "UAT passed"/],
    [[steps, said('UAT passed', 3), said('## UAT steps\nAgain, after the fix.', 4)], /from Todd saying "UAT passed"/],
  ] as const) {
    const refused = await close([...comments]);
    assert.deepEqual([refused.code, refused.moves], [1, []], refused.text);
    assert.match(refused.text, missing);
  }
  assert.deepEqual((await close([steps, said('All good, UAT passed.', 3)])).moves, ['done']);
  assert.deepEqual((await close([], ['Tools'])).moves, ['done']);
});

test('a card that ran its case before the work closes only after the same run on the live site', async () => {
  const after: RunRecord = { card: 'JUL-507', run: 'after', site: LIVE, commit: 'c9eb0511', at: '2026-12-28T07:00:00Z', steps: stepsHash('steps'), outcome: 'passed', seen: [], failure: null, pages: [] };
  const close = async (saved: RunRecord | null) => {
    const card = world();
    card.deps.cardRun = async () => ({ steps: 'steps', after: saved });
    return { code: await run(['JUL-507', '--check'], card.deps), text: card.text() };
  };
  assert.equal((await close(after)).code, 0);
  for (const [saved, problem] of [[null, /No record/], [{ ...after, outcome: 'failed' }, /did not pass/], [{ ...after, steps: 'x' }, /other steps/]] as const) {
    const refused = await close(saved);
    assert.equal(refused.code, 1);
    assert.match(refused.text, problem);
  }
});
