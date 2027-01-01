// One test for each done item the gate and the pull request check hold.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { run as checkProof } from './check-proof.ts';
import { LIVE, run, type Card, type Deps, type PullRequest } from './close-card.ts';
import { AXIOM_DATASET, formatEvent } from './observe-plan.ts';
import { type RunRecord } from './card-run-plan.ts';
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
const line = (result = 'held', tried = 'a soup from a blog', commit = 'c9eb0511', picture = shot, sentence = 1) => `${sentence} | ${result} | ${tried} | seen in the list | ${picture} | ${commit}`;
const plan = (...lines: string[]) => `## Check plan\nChecked by Ann, who did not build it.\n\n${lines.join('\n')}`;
const BEFORE: RunRecord = { card: 'JUL-507', run: 'before', site: LIVE, commit: 'c9eb0511', at: '2026-12-28T01:00:00Z', steps: 's', outcome: 'failed', seen: [], failure: null, pages: [] };

type World = { card?: Partial<Card>; completed?: string[]; pushed?: { pushes: Push[]; commits: Commit[] }; before?: RunRecord | null; live?: { commit: string; at: string } | null; app?: boolean };
function world(over: Partial<PullRequest> | null = {}, { card = {}, completed = [], pushed = { pushes: [], commits: [] }, before: ran = BEFORE, live = null, app = false }: World = {}) {
  const heard: string[] = [];
  const posted: string[] = [];
  const moves: string[] = [];
  let broken = 0;
  const found: Card = { id: 'id', title: 'gate', description: '', state: 'started', labels: [], comments: [], ...card, states: [{ id: 'doing', type: 'started', name: 'Implementation' }, { id: 'uat', type: 'started', name: 'UAT' }, { id: 'done', type: 'completed', name: 'Complete' }] };
  const deps: Deps = {
    pulls: async () => over ? [{ number: 900, title: 'gate (JUL-507)', url: 'https://github.example/pull/900', headRefName: 'x', mergedAt: '2026-12-28T06:00:00Z', mergeCommit: { oid: 'abc' }, body: body(), comments: [review()], files: [{ path: app ? 'app/page.tsx' : 'scripts/gate.ts' }], ...over }] : [],
    pushes: async () => pushed,
    // A commit beginning "0ld" is one from before the merge.
    deployed: async commit => !commit.startsWith('01d'),
    before: async () => ran,
    goLive: async () => live,
    broke: async () => { broken += 1; },
    linear: async () => ({ card: async () => found, completedSince: async () => completed, inState: async () => [], comment: async (_, text) => { posted.push(text); }, move: async (_, state) => { moves.push(state); } }),
    say: one => heard.push(one),
  };
  return { deps, posted, moves, broken: () => broken, text: () => heard.join('\n') };
}

/** An app change with its list and these check plans. */
const appCard = (plans: string[] = [plan(line())], list = LIST, over: World = {}) =>
  world({}, { app: true, ...over, card: { comments: [said(list, 1), ...plans.map((text, at) => said(text, 2 + at))], ...over.card } });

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
  assert.ok(closed.text().includes(closed.posted[0]));
});

test('item 3: the audit lists a Complete card with no evidence comment', async () => {
  const bare = world({}, { card: { state: 'completed', comments: [said('Looks done.')] }, completed: ['JUL-9'] });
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

test('an app change closes on its done list and check plan, whatever its labels, and says what was seen', async () => {
  const closed = appCard();
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  assert.deepEqual(closed.moves, ['done']);
  assert.match(closed.posted[0], /1\. Pressing Keep lists the recipe\.\n {3}- a soup from a blog: seen in the list/);
  // Any plain sentences, however many and however long.
  const many = ['## Done list', 'Written by the Chief of Staff, 1 January, for the gate.', ...Array.from({ length: 12 }, (_, at) => `${at + 1}\\. ${'We never do not see it, whatever we click in the code. '.repeat(at + 1)}`)].join('\n');
  const long = appCard([plan(...Array.from({ length: 12 }, (_, at) => line('held', 'one real soup', 'c9eb0511', shot, at + 1)))], many);
  assert.equal(await run(['JUL-507', '--check'], long.deps), 0, long.text());
});

test('an app change stays open until each sentence has live evidence from someone who did not build it', async () => {
  const two = `${LIST}\n2. It opens.`;
  for (const [card, problem] of [
    [appCard(undefined, '## Notes\n1. x'), /no "## Done list" written by the Chief of Staff/],
    [appCard(undefined, '## Done list\n1. Pressing Keep lists the recipe.'), /no line "Written by the Chief of Staff, <when>"/],
    [appCard([]), /No case of any sentence is checked/],
    [appCard(undefined, two), /Nobody has checked sentence 2, "It opens\."/],
    [appCard([`## Check plan\n${line()}`]), /no line "Checked by <name>, who did not build it\."/],
    [appCard([plan(line()).replace('Ann', '<your name>')]), /no line "Checked by/],
    [appCard([plan(line('held', 'a soup from a blog', 'c9eb0511', `${tests}.gone`))]), /is not a file with something in it/],
    [appCard([plan(line('held', 'a soup from a blog', 'c9eb0511', tests))]), /Test output and green CI are not evidence/],
    [appCard([plan(line('held', 'a soup from a blog', '01d00000'))]), /which is not main with this merge in it/],
    [appCard([plan(line('held', `${LIVE}/recipes/smoke-seed-soup`))]), /A practice recipe is not a real case/],
    [appCard([plan(line(), '1 | broke | a tart')]), /Not a case line/],
    [appCard([plan(line().replace('seen in the list', ''))]), /Not a case line/],
  ] as const) {
    assert.equal(await run(['JUL-507'], card.deps), 1, card.text());
    assert.match(card.text(), problem);
    assert.deepEqual(card.moves, []);
  }
});

test('a broken case keeps the card open until a later check of that case held', async () => {
  const broke = plan(line(), line('broke', 'a tart with a range'));
  for (const later of [[], [plan(line())], [plan(line('held', 'another tart'))]]) {
    const card = appCard([broke, ...later]);
    assert.equal(await run(['JUL-507'], card.deps), 1, card.text());
    assert.match(card.text(), /Sentence 1 broke in "a tart with a range"/);
  }
  const fixed = appCard([broke, plan(line('held', 'A tart with a  range'))]);
  assert.equal(await run(['JUL-507', '--check'], fixed.deps), 0, fixed.text());
});

test('an app change stays open until the run before the work shows the fault', async () => {
  for (const [ran, problem] of [
    [null, /nothing shows the fault/],
    [{ ...BEFORE, outcome: 'passed' }, /does not show the fault/],
    [{ ...BEFORE, outcome: 'passed', answered: 'It is rare.' }, /does not show the fault/],
    [{ ...BEFORE, outcome: 'broke' }, /does not show the fault/],
  ] as const) {
    const card = appCard(undefined, LIST, { before: ran });
    assert.equal(await run(['JUL-507'], card.deps), 1);
    assert.match(card.text(), problem);
  }
});

test('a passed run before the work closes only a change the household cannot notice, with its saved observe output', async () => {
  const unnoticed = `${LIST}\n\nThe household cannot notice this change.`;
  const passed = (answered?: string): RunRecord => ({ ...BEFORE, outcome: 'passed', answered });
  const named = passed(`The fault before the work: ${observed}, line 2: no mark.`);
  for (const [list, ran] of [
    [LIST, named],
    [unnoticed, passed()],
    [unnoticed, passed('It is rare.')],
    [unnoticed, passed(`The fault before the work: ${observed}.gone, line 2.`)],
    [unnoticed, passed(`The fault before the work: ${tests}, line 2.`)],
    // A relative name is read later from another folder, and its tail is not the file it means.
    [unnoticed, passed('The fault before the work: observe.txt, line 2.')],
    [unnoticed, passed(`The fault before the work: .${observed}, line 2.`)],
    [unnoticed, passed(`The fault before the work: saved${observed}, line 2.`)],
    [`${LIST}\n2. The household cannot notice this change.`, named],
  ] as const) {
    const card = appCard(undefined, list, { before: ran });
    assert.equal(await run(['JUL-507', '--check'], card.deps), 1, card.text());
    assert.match(card.text(), /(does not show the fault|Nobody has checked sentence 2)/);
  }
  const closed = appCard(undefined, unnoticed, { before: named });
  assert.equal(await run(['JUL-507', '--check'], closed.deps), 0, closed.text());
  const ticked = appCard(undefined, unnoticed, { before: passed(`The fault before the work: \`${observed}\`.`) });
  assert.equal(await run(['JUL-507', '--check'], ticked.deps), 0, ticked.text());
  const relative = appCard(undefined, unnoticed, { before: passed('See ./observe.txt.') });
  assert.equal(await run(['JUL-507', '--check'], relative.deps), 1);
  assert.match(relative.text(), /saved answer naming the full path, or one from ~, of pnpm observe output/);
});

test('saved pnpm observe --issue output is observe output, and a note that quotes a line of it is not', async () => {
  const saved = join(folder, 'issue.txt');
  const check = async (text: string) => {
    await writeFile(saved, text);
    const card = appCard([plan(line('held', 'a soup from a blog', 'c9eb0511', saved))]);
    return run(['JUL-507', '--check'], card.deps);
  };
  const event = formatEvent({ dateCreated: '2026-12-28T01:00:00Z', tags: [{ key: 'route', value: '/api/x' }] });
  assert.equal(await check(`Sentry issue 123\n${event}\n`), 0);
  assert.equal(await check('Sentry issue 123\r\nlatest event \r\ntags: -\r\n'), 0);
  for (const note of [`Sentry issue 123\n`, `${event}\n`, `Sentry issue 123\ntags: -\n`, `I read Sentry issue 123, the latest event and its tags: fine.\n`, 'Sentry issue follow-up\nlatest event to confirm\ntags: check later\n']) {
    assert.equal(await check(note), 1, note);
  }
});

test('a card of recipes only closes on its done list and check plan, and can go to Todd', async () => {
  const only = plan(line()).replace('\n\n', '\nRecipes only; Julia unchanged.\n');
  const comments = [said(LIST, 1), said(only, 2)];
  const closed = world(null, { card: { comments }, before: null });
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  const handed = world(null, { card: { labels: [PRODUCT], comments } });
  const steps = join(folder, 'uat.md');
  await writeFile(steps, '## UAT steps\n1. Open a recipe.\n');
  assert.equal(await ready(['JUL-507', '--post', steps], handed.deps), 0, handed.text());
  assert.deepEqual(handed.moves, ['uat']);
  const unready = world(null, { card: { labels: [PRODUCT], comments: [comments[0] as CardComment] } });
  assert.equal(await ready(['JUL-507', '--post', steps], unready.deps), 1);
  assert.deepEqual([unready.posted, unready.moves], [[], []]);
  for (const [pull, card, problem] of [
    [null, [said(LIST, 1), said(plan(line()), 2)], /No merged pull request names JUL-507/],
    [{ files: [{ path: 'app/page.tsx' }] }, comments, /says recipes only, but pull request #900/],
    [null, [said(only, 2)], /no "## Done list"/],
    [null, [said(LIST, 1), said(only.replace(/^1 \|.*$/m, ''), 2)], /No case of any sentence is checked/],
  ] as const) {
    const refused = world(pull as Partial<PullRequest> | null, { card: { comments: [...card] } });
    assert.equal(await run(['JUL-507'], refused.deps), 1, refused.text());
    assert.match(refused.text(), problem);
  }
});

test('a card already in work when the rule went live is sent to the scripts it started under', async () => {
  const live = { commit: 'f00dfeed', at: '2027-01-02T00:00:00Z' };
  const old = world({}, { live, card: { startedAt: '2027-01-01T23:00:00.000Z' } });
  assert.equal(await run(['JUL-507', '--check'], old.deps), 1);
  assert.match(old.text(), /git worktree add --detach \/tmp\/julia-old-rule f00dfeed\^; \} && node \/tmp\/julia-old-rule\/scripts\/close-card\.ts JUL-507 --check/);
  assert.equal(await ready(['JUL-507'], old.deps), 1);
  assert.match(old.text(), /julia-old-rule\/scripts\/ready-for-todd\.ts JUL-507/);
  // A card Linear gave no start time is dated by its pull request or its run before the work.
  for (const early of [world({ createdAt: '2027-01-01T23:00:00Z' }, { live }), world({}, { live, before: BEFORE })]) {
    assert.equal(await run(['JUL-507', '--check'], early.deps), 1, early.text());
    assert.match(early.text(), /julia-old-rule/);
  }
  const later = world({}, { live, before: null, card: { startedAt: '2027-01-02T01:00:00.000Z' } });
  assert.equal(await run(['JUL-507', '--check'], later.deps), 0, later.text());
});

test('a card that cannot be checked exits 2 and is reported', async () => {
  const card = world();
  card.deps.linear = async () => { throw new Error('Linear answered 500'); };
  assert.equal(await run(['JUL-507'], card.deps), 2);
  assert.equal(await ready(['JUL-507'], card.deps), 2);
  assert.equal(card.broken(), 2);
});

test('a missing or prose-only check plan is refused once, with a case line to copy', async () => {
  for (const plans of [[], ['## Check plan\nChecked by Ann, who did not build it.\n\n- Tried a soup and it worked.']]) {
    const card = appCard(plans, `${LIST}\n2. It opens.`);
    assert.equal(await run(['JUL-507'], card.deps), 1);
    assert.equal(card.text().match(/^ {2}\S.*/gm)!.length, 1, card.text());
    assert.match(card.text(), /## Check plan\nChecked by <name>, who did not build it\.\n1 \| held \|/);
  }
});

test('ordinary wordings, emphasis and a Markdown table are read', async () => {
  for (const writer of ['Written by the Chief of Staff on 1 January.', 'Written by Chief of Staff — 1 January.', '*Written by the Chief of Staff, 1 January.*', '**Written by:** the Chief of Staff']) {
    const card = appCard(undefined, LIST.replace(/Written by.*January\./, writer));
    assert.equal(await run(['JUL-507', '--check'], card.deps), 0, `${writer}\n${card.text()}`);
  }
  const table = `| Sentence | Result | Tried | Seen | Picture | Commit |\n| --- | :---: | --- | --- | --- | --- |\n| ${line('held', 'a soup', 'C9EB051')} |`;
  for (const checker of ['Checked by Sarah, who didn’t build it.', 'Checked by Sarah (not the builder).', '_Checked by Sarah, who did not build it._']) {
    const card = appCard([`## **Check plan**\n${checker}\n\n${table}`]);
    assert.equal(await run(['JUL-507', '--check'], card.deps), 0, `${checker}\n${card.text()}`);
  }
});

test('no broken case and no sentence is lost to a heading or a number said twice', async () => {
  const twice = appCard([`${plan(line('broke', 'a tart'))}\n\n${plan(line())}`]);
  assert.equal(await run(['JUL-507'], twice.deps), 1, twice.text());
  assert.match(twice.text(), /Sentence 1 broke in "a tart"/);
  // A table with no heading row: Linear draws the divider under the first case.
  const first = appCard([plan(`| ${line('broke', 'a tart')} |`, '| - | - | - | - | - | - |', `| ${line()} |`)]);
  assert.equal(await run(['JUL-507'], first.deps), 1, first.text());
  assert.match(first.text(), /broke in "a tart"/);
  for (const list of [`${LIST}\n1. It opens.`, `${LIST}\n\n${LIST}`]) {
    const card = appCard(undefined, list);
    assert.equal(await run(['JUL-507'], card.deps), 1, card.text());
    assert.match(card.text(), /have the same number/);
  }
});
