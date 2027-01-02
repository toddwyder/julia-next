// One test for each done item the gate and the pull request check hold.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { run as checkProof } from './check-proof.ts';
import { LIVE, run, type Card, type Deps, type PullRequest } from './close-card.ts';
import { AXIOM_DATASET, formatEvent } from './observe-plan.ts';
import type { Commit, Push } from './proof-plan.ts';
import { run as ready } from './ready-for-todd.ts';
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
  `## Proof\n### Failures reported\nNone can fail.\n### Evidence\n${evidence}\n### Not proven\nSafari.\n`;
const comment = (text: string, hour = 5) => ({ createdAt: `2026-12-28T0${hour}:00:00Z`, body: text });
const review = (fixes = 'None') => comment(`## Proof review\n### Fixes within the approved sentence\n${fixes}\n### Suggestions for Todd\n- A dark screenshot too.`);

const said = (body: string, hour = 5, userId: string | null = OWNER): CardComment => ({ body, createdAt: `2026-12-28T0${hour}:00:00Z`, userId });
const LIST = '## Done list\n\nWritten by the Chief of Staff, 1 January.\n\n1. Pressing Keep lists the recipe.';
const HEAD = 'c9eb0511'.repeat(5);
const yes = (commit = HEAD, authorAssociation = 'COLLABORATOR', lines = '1. The e2e run on the test site.') =>
  ({ ...comment(`## Release yes\nWritten by the Chief of Staff, 1 January.\nCommit: ${commit}\n${lines}`, 6), authorAssociation });
type World = { card?: Partial<Card>; completed?: string[]; pushed?: { pushes: Push[]; commits: Commit[] }; app?: boolean; release?: PullRequest['comments']; same?: boolean };
function world(over: Partial<PullRequest> | null = {}, { card = {}, completed = [], pushed = { pushes: [], commits: [] }, app = false, release = [yes()], same = false }: World = {}) {
  const heard: string[] = [];
  const posted: string[] = [];
  const moves: string[] = [];
  let broken = 0;
  const found: Card = { id: 'id', title: 'gate', description: '', state: 'started', labels: [], comments: [], ...card, states: [{ id: 'doing', type: 'started', name: 'Implementation' }, { id: 'uat', type: 'started', name: 'UAT' }, { id: 'done', type: 'completed', name: 'Complete' }] };
  const deps: Deps = {
    pulls: async () => over ? [{ number: 900, title: 'gate (JUL-507)', url: 'https://github.example/pull/900', headRefName: 'x', mergedAt: '2026-12-28T06:00:00Z', mergeCommit: { oid: 'abc' }, headRefOid: HEAD, body: body(), comments: [{ ...review(), authorAssociation: 'OWNER' }, ...(app ? release : [])], files: [{ path: app ? 'app/page.tsx' : 'scripts/gate.ts' }], ...over }] : [],
    pushes: async () => pushed,
    shipsSame: async () => same,
    // A commit beginning "0ld" is one from before the merge.
    deployed: async commit => !commit.startsWith('01d'),
    broke: async () => { broken += 1; },
    linear: async () => ({ card: async () => found, completedSince: async () => completed, inState: async () => [], comment: async (_, text) => { posted.push(text); }, move: async (_, state) => { moves.push(state); } }),
    say: one => heard.push(one),
  };
  return { deps, posted, moves, broken: () => broken, text: () => heard.join('\n') };
}

const appCard = (list = LIST, over: World = {}) => world({}, { app: true, ...over, card: { comments: [said(list, 1)], ...over.card } });

test('item 1: a pull request without a complete Proof section fails the check, and one with it passes', async () => {
  const event = join(folder, 'event.json');
  await writeFile(event, '{"pull_request":{"number":7}}');
  const check = (description: string) => checkProof({
    env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event } as unknown as NodeJS.ProcessEnv,
    fetchImpl: (async () => Response.json({ body: description })) as typeof fetch,
    say: () => {},
  });
  assert.deepEqual([await check('Just words.'), await check(body().replace('Safari.', '<!-- todo -->')), await check(body().replace(/### Evidence[^#]*/, '')), await check(body().replace('Failures reported', 'Other'))], [1, 1, 0, 1]);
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
  assert.match(closed.posted[0], /recipes c9eb0511/);
  assert.equal(await run(['JUL-507'], world({ files: [{ path: 'package.json' }] }, { same: true }).deps), 0);
  assert.ok(closed.text().includes(closed.posted[0]));
});

test('item 3: the audit lists a Complete card with no evidence comment', async () => {
  const bare = world({}, { card: { state: 'completed', comments: [said('Looks done.')] }, completed: ['JUL-9'] });
  assert.equal(await run(['--audit'], bare.deps), 1);
  assert.match(bare.text(), /NO EVIDENCE {2}JUL-9/);
  assert.deepEqual(bare.moves, []);
});

test('item 6: only fixes within the sentence block, and three fix pushes need a design review', async () => {
  const closes = async (said: ReturnType<typeof review>[], fixes = 0) => {
    const comments = said.map(one => ({ ...one, authorAssociation: 'OWNER' }));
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
  const steps = said('## UAT steps\n1. Open the list. Then comment "UAT passed".', 2);
  const close = async (comments: CardComment[], labels = [PRODUCT]) => {
    const card = world({}, { card: { labels, comments } });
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
    [[steps, said('UAT passed', 3, null)], /from Todd saying "UAT passed"/],
    [[steps, said('UAT passed', 3), said('## UAT steps\nAgain, after the fix.', 4)], /from Todd saying "UAT passed"/],
  ] as const) {
    const refused = await close([...comments]);
    assert.deepEqual([refused.code, refused.moves], [1, []], refused.text);
    assert.match(refused.text, missing);
  }
  assert.deepEqual((await close([steps, said('All good, UAT passed.', 3)])).moves, ['done']);
  assert.deepEqual((await close([], ['Tools'])).moves, ['done']);
});

test('an app change closes on the release yes for the merged commit, and the card is told that yes', async () => {
  const closed = appCard();
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  assert.deepEqual(closed.moves, ['done']);
  assert.match(closed.posted[0], /## Release yes\nWritten by the Chief of Staff[^]*Commit: c9eb0511/);
});

test('an app change stays open without a trusted release yes that names the merged commit and every sentence', async () => {
  for (const [card, problem] of [
    [appCard(LIST, { release: [] }), /#900: It reaches the household and no "## Release yes" comment/],
    // package.json holds the app's build and start commands.
    [world({ files: [{ path: 'package.json' }] }, { card: { comments: [said(LIST, 1)] } }), /#900: It reaches the household and no "## Release yes" comment/],
    // The repository is public: anyone can write one.
    [appCard(LIST, { release: [yes(HEAD, 'NONE')] }), /no "## Release yes" comment/],
    [appCard(LIST, { release: [yes('0'.repeat(40))] }), /names 00000000; the head is now c9eb0511/],
    [appCard(`${LIST}\n2. It opens.`), /no line "2\. /],
    [appCard('## Notes\n1. x'), /no "## Done list" written by the Chief of Staff/],
    [appCard(`${LIST}\n1. It opens.`), /have the same number/],
  ] as const) {
    assert.equal(await run(['JUL-507'], card.deps), 1, card.text());
    assert.match(card.text(), problem);
    assert.deepEqual([card.posted, card.moves], [[], []]);
  }
});

test('saved pnpm observe --issue output is observe output, and a note that quotes a line of it is not', async () => {
  const saved = join(folder, 'issue.txt');
  const check = async (text: string) => {
    await writeFile(saved, text);
    return run(['JUL-507', '--check'], world({ body: body(`- ${shot} ${LIVE}/recipes c9eb0511\n- ${saved}`) }).deps);
  };
  const event = formatEvent({ dateCreated: '2026-12-28T01:00:00Z', tags: [{ key: 'route', value: '/api/x' }] });
  assert.equal(await check(`Sentry issue 123\n${event}\n`), 0);
  assert.equal(await check('Sentry issue 123\r\nlatest event \r\ntags: -\r\n'), 0);
  for (const note of [`Sentry issue 123\n`, `${event}\n`, `Sentry issue 123\ntags: -\n`, `I read Sentry issue 123, the latest event and its tags: fine.\n`, 'Sentry issue follow-up\nlatest event to confirm\ntags: check later\n']) {
    assert.equal(await check(note), 1, note);
  }
});

test('a card of recipes only closes on its done list and that line, and can go to Todd', async () => {
  const comments = [said(LIST, 1), said('Recipes only; Julia unchanged.', 2)];
  const closed = world(null, { card: { comments } });
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  assert.match(closed.posted[0], /1\. Pressing Keep lists the recipe\./);
  const handed = world(null, { card: { labels: [PRODUCT], comments } });
  const steps = join(folder, 'uat.md');
  await writeFile(steps, '## UAT steps\n1. Open a recipe.\n');
  assert.equal(await ready(['JUL-507', '--post', steps], handed.deps), 0, handed.text());
  assert.deepEqual(handed.moves, ['uat']);
  for (const [pull, card, problem] of [
    [null, [said(LIST, 1)], /No merged pull request names JUL-507/],
    [{ files: [{ path: 'app/page.tsx' }] }, comments, /says recipes only, but pull request #900/],
    [null, [said('Recipes only; Julia unchanged.', 2)], /no "## Done list"/],
  ] as const) {
    const refused = world(pull as Partial<PullRequest> | null, { card: { comments: [...card] } });
    assert.equal(await run(['JUL-507'], refused.deps), 1, refused.text());
    assert.match(refused.text(), problem);
  }
});

test('a card that cannot be checked exits 2 and is reported', async () => {
  const card = world();
  card.deps.linear = async () => { throw new Error('Linear answered 500'); };
  assert.equal(await run(['JUL-507'], card.deps), 2);
  assert.equal(await ready(['JUL-507'], card.deps), 2);
  assert.equal(card.broken(), 2);
});
