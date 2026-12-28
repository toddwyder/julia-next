// What `pnpm close-card` must refuse, what it must let through, and what the pull request check
// fails. Run with: node --test scripts/close-card.test.ts
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { execFileSync } from 'node:child_process';

import { run as checkProof } from './check-proof.ts';
import { runAtBase, runMerged } from './proof-check-run.ts';
import { record, sha256 } from './proof-record.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { fixPushes, type Commit, type Push } from './proof-plan.ts';
import { deployed, pushes, run, type Deps, type LinearCard, type PullRequest } from './close-card.ts';

const HEAD = 'c9eb0511bb566394e96163fce99238d0b5203b54';
const SHORT = HEAD.slice(0, 8);
let folder: string;
const LIVE = 'https://julia-next-hazel.vercel.app';
/** The first bytes of a PNG, which is how the gate tells a picture. */
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const OBSERVED = `Axiom ${AXIOM_DATASET}: events in the last 1h, test events left out (--tests shows them)\nnone\n`;
let shot: string;
let observed: string;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'close-card-test-'));
  shot = join(folder, 'recipes.png');
  observed = join(folder, 'observe.txt');
  await writeFile(shot, PNG);
  await writeFile(observed, OBSERVED);
  await writeFile(join(folder, 'tests.txt'), 'ok 1 - keeps the recipe\nℹ pass 1016\nℹ fail 0\n');
  await writeFile(join(folder, 'empty.png'), '');
  await mkdir(join(folder, 'a-folder'));
});
after(() => rm(folder, { recursive: true, force: true }));

/** The evidence lines of a complete proof; `picture` is what follows the screenshot's path. */
const listed = (picture = `${LIVE}/recipes ${SHORT}`) => `- ${shot} ${picture}\n- ${observed}`;

type Parts = Partial<Record<'card' | 'head' | 'action' | 'evidence' | 'madeBy' | 'why' | 'notProven' | 'observability' | 'recurrence', string>>;

function body(parts: Parts = {}) {
  const part = {
    card: 'JUL-507', head: HEAD,
    action: 'Pressed Keep on https://proof.example/recipes in Chrome and saw the recipe in the Library.',
    evidence: listed(),
    madeBy: '`pnpm observe` and Chrome',
    why: 'The card says Keep stores the recipe, and the run shows it stored and listed.',
    notProven: 'Chrome on a Mac was not driven.',
    observability: '`julia-next.recipes` `import ok`, seen with `pnpm observe --tests`.',
    recurrence: 'Not a bug fix',
    ...parts,
  };
  return [
    'Some words.', '## Proof', '<!-- a comment -->', `Card: ${part.card}`, `Head: ${part.head}`,
    '### Real action', part.action, '### Evidence', part.evidence, `Made by: ${part.madeBy}`,
    '### Why this proves it is done', part.why, '### Not proven', part.notProven,
    '### Observability', part.observability, '### Recurrence check', part.recurrence, '## UAT', 'later',
  ].join('\r\n');
}

const review = (fixes = 'None', head = HEAD, createdAt = '2026-12-28T05:00:00Z', suggestions = '- A dark screenshot too.') =>
  ({ createdAt, body: `## Proof review\nHead: ${head}\n### Fixes within the approved sentence\n${fixes}\n### Suggestions for Todd\n${suggestions}` });

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 900, title: 'feat: gate (JUL-507)', url: 'https://github.example/pull/900', body: body(),
  headRefName: 't3/close-card-gate', headRefOid: HEAD, mergedAt: '2026-12-28T04:56:18Z', mergeCommit: { oid: HEAD }, comments: [review()], ...over,
});

type World = { pushed?: { pushes: Push[]; commits: Commit[] }; deployed?: (commit: string) => boolean; check?: (check: { path: string; name: string }) => { ok: boolean; why: string }; repo?: (commit: string, path: string) => string | null; pulls?: PullRequest[]; web?: (url: string) => Response | Promise<Response>; card?: Partial<LinearCard>; linearDown?: boolean; githubDown?: boolean; completed?: string[] };

function world(options: World = {}) {
  const said: string[] = [];
  const logged: Record<string, any>[] = [];
  const comments: string[] = [...options.card?.comments ?? []];
  const moves: string[] = [];
  let state = options.card?.stateType ?? 'started';
  const read = () => { if (options.githubDown) throw new Error('gh is signed out'); return options.pulls ?? [pull()]; };
  const deps: Deps = {
    pulls: async () => read(),
    pull: async number => read().find(one => one.number === number)!,
    fetch: (async (url: string) => (options.web ?? (() => new Response('picture')))(url)) as typeof fetch,
    repoFile: async (commit, path) => path === 'package.json' ? '{"scripts":{"smoke":"node scripts/smoke.ts","test:e2e":"e2e run"}}' : (options.repo ?? (() => "test('keeps the recipe', () => {})"))(commit, path),
    runCheck: async (_, check) => ({ ...(options.check ?? (() => ({ ok: true, why: 'passes at the head and fails with the fix put back' })))(check), base: 'b', reverted: ['lib/keep.ts'] }),
    linear: async () => {
      if (options.linearDown) throw new Error('no LINEAR_API_KEY');
      return {
        card: async identifier => ({
          id: identifier, identifier, stateType: state, comments,
          states: [{ id: 'doing', name: 'In Progress', type: 'started', position: 1 }, { id: 'done', name: 'Complete', type: 'completed', position: 2 }],
        }),
        completedSince: async () => options.completed ?? [],
        comment: async (_, text) => { comments.push(text); },
        move: async (_, stateId) => { moves.push(stateId); state = stateId === 'done' ? 'completed' : 'started'; },
      };
    },
    pushes: async () => options.pushed ?? { pushes: [], commits: [] },
    deployed: async commit => (options.deployed ?? (() => true))(commit),
    say: line => said.push(line),
    log: async entry => { logged.push(entry); },
    now: () => Date.parse('2026-12-28T06:00:00Z'),
  };
  return { deps, said, logged, comments, moves, text: () => said.join('\n') };
}

/** Runs the gate on one pull request and names the rules it refused and could not check. */
async function gate(over: Partial<PullRequest>, options: World = {}) {
  const here = world({ pulls: [pull(over)], ...options });
  const exit = await run(['JUL-507', '--check'], here.deps);
  return { exit, rules: here.logged[0].rules as string[], unsure: here.logged[0].unsure as string[], text: here.text() };
}

test('a complete proof with a passing review is let through, and the verdict is logged', async () => {
  const here = world();
  assert.equal(await run(['JUL-507', '--check'], here.deps), 0, here.text());
  assert.match(here.text(), /^PROVEN {2}JUL-507 {2}pull request #900, merged head c9eb0511$/);
  assert.equal(here.logged[0].verdict, 'PROVEN');
  assert.equal(here.logged[0].at, 'Dec 27, 2026, 10:00 PM Pacific');
  assert.equal(here.logged[0].evidence.length, 2);
  assert.deepEqual(here.logged[0].runs, []);
  assert.deepEqual(here.comments, []);
});

test('each missing part is refused by name', async () => {
  const cases: [Parts, string][] = [
    [{ card: '' }, 'card'], [{ head: '' }, 'head'], [{ action: '' }, 'action'], [{ evidence: '' }, 'evidence'],
    [{ madeBy: '' }, 'made-by'], [{ why: '' }, 'why'], [{ why: 'it works' }, 'why'], [{ notProven: '' }, 'not-proven'],
    [{ observability: '' }, 'observability'], [{ observability: 'It is logged.' }, 'observability'],
    [{ action: '<!-- what was done -->' }, 'action'], [{ notProven: 'TODO' }, 'not-proven'],
  ];
  for (const [parts, rule] of cases) {
    const result = await gate({ body: body(parts) });
    assert.equal(result.exit, 1, `${JSON.stringify(parts)}\n${result.text}`);
    assert.ok(result.rules.includes(rule), `${JSON.stringify(parts)} gave ${result.rules}`);
    assert.ok(result.text.includes(`refused [${rule}]`));
  }
  assert.deepEqual((await gate({ body: 'No proof here.' })).rules, ['no-proof']);
});

test('a plain "No event" with a reason is an answer', async () => {
  assert.equal((await gate({ body: body({ observability: 'No event: this is a local tool with no server.' }) })).exit, 0);
});

/** The gate's answer on a proof with these evidence lines. */
const evidenced = (lines: string, options: World = {}) => gate({ body: body({ evidence: lines }) }, options);

test('test output, a green CI run and a local or emulator screen are refused as evidence', async () => {
  const rules = async (lines: string) => { const found = await evidenced(lines); assert.equal(found.exit, 1, found.text); return found.rules; };
  assert.deepEqual(await rules(`- ${folder}/tests.txt`), ['evidence-kind', 'no-picture', 'no-observe']);
  assert.deepEqual(await rules(`${listed()}\n- ${folder}/tests.txt`), ['evidence-kind']);
  assert.deepEqual(await rules(`${listed()}\n- https://github.com/toddwyder/julia-next/actions/runs/1`), ['evidence-kind']);
  // A picture hosted somewhere else is not a file the gate holds, whatever it serves.
  assert.deepEqual((await evidenced(`${listed()}\n- https://pictures.example/a.png`, { web: () => new Response(PNG) })).rules, ['evidence-kind']);
  for (const local of ['http://localhost:3000/recipes', 'http://127.0.0.1:4000/emulator', 'https://julia-next-git-preview-x.vercel.app/recipes']) {
    assert.deepEqual(await rules(listed(`${local} ${SHORT}`)), ['not-live'], local);
  }
  assert.deepEqual(await rules(listed(`${LIVE}/recipes http://localhost:3000 ${SHORT}`)), ['not-live']);
});

test('a screenshot names the address it shows and the deployed commit, and pnpm observe output comes with it', async () => {
  const rules = async (lines: string, options: World = {}) => (await evidenced(lines, options)).rules;
  assert.deepEqual(await rules(listed(SHORT)), ['address']);
  assert.deepEqual(await rules(listed(`${LIVE}/recipes`)), ['commit']);
  assert.deepEqual(await rules(listed(), { deployed: () => false }), ['not-deployed']);
  assert.deepEqual(await rules(`- ${shot} ${LIVE}/recipes ${SHORT}`), ['no-observe']);
  assert.deepEqual(await rules(`- ${observed}`), ['no-picture']);
  const unsure = await evidenced(listed(), { deployed: () => { throw new Error('git could not fetch'); } });
  assert.deepEqual([unsure.exit, unsure.unsure], [2, ['commit-unchecked']]);
  const clip = join(folder, 'two-phones.webm');
  await writeFile(clip, Buffer.from('1a45dfa3', 'hex'));
  assert.equal((await evidenced(`- ${clip} | ${LIVE}/shopping | commit ${HEAD}\n- ${observed}`)).exit, 0);
});

test('a commit counts as deployed only when it is on main with the merge in it', async () => {
  const asked: string[] = [];
  const git = (fails: string) => (...args: string[]) => { asked.push(args.join(' ')); if (args.join(' ').includes(fails)) throw new Error('no'); return ''; };
  assert.equal(await deployed('live', 'merge', git('never')), true);
  assert.deepEqual(asked, ['fetch --quiet origin main', 'merge-base --is-ancestor live origin/main', 'merge-base --is-ancestor merge live']);
  assert.equal(await deployed('live', 'merge', git('live origin/main')), false);
  assert.equal(await deployed('live', 'merge', git('merge live')), false);
  await assert.rejects(deployed('live', 'merge', git('fetch')));
});

test('a file that is missing, empty, a folder or not a full path is dead', async () => {
  for (const path of [`${folder}/gone.png`, `${folder}/empty.png`, `${folder}/a-folder`, 'e2e/shot.png']) {
    const result = await evidenced(`${listed()}\n- ${path}`);
    assert.deepEqual([result.exit, result.rules], [1, ['dead-link']], path);
  }
});

test('a link that is gone is refused, wherever in the Proof it is written', async () => {
  const gone = (url: string) => new Response('page', { status: url.includes('old') ? 404 : 200 });
  const linked = await gate({ body: body({ evidence: `${listed()}\n- https://proof.example/${SHORT}/old` }) }, { web: gone });
  assert.deepEqual([linked.exit, linked.rules], [1, ['dead-link', 'evidence-kind']]);
  assert.match(linked.text, /answered 404/);
  const written = await gate({ body: body({ action: 'Drove https://proof.example/old today.' }) }, { web: gone });
  assert.deepEqual(written.rules, ['dead-link']);
  const nowhere = await gate({}, { web: () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  assert.deepEqual(nowhere.rules, ['dead-link', 'dead-link']);
});

test('a link that could not be asked is not a pass and not the builder’s failure', async () => {
  for (const web of [() => new Response('', { status: 503 }), () => new Response('', { status: 403 }), () => { throw new Error('timed out'); }]) {
    const result = await gate({}, { web });
    assert.deepEqual([result.exit, result.rules, result.unsure], [2, [], ['link-unchecked', 'link-unchecked']], result.text);
    assert.match(result.text, /^COULD NOT CHECK/);
  }
});

test('only the review’s fixes within the approved sentence block; suggestions for Todd never do', async () => {
  const rules = async (comments: PullRequest['comments']) => (await gate({ comments })).rules;
  assert.deepEqual(await rules([review('None', HEAD, '2026-12-28T05:00:00Z', '- Rewrite it all.\n- Verdict: FAIL, in my opinion.')]), []);
  assert.deepEqual(await rules([review('- Keep does not store the recipe.')]), ['review-fixes']);
  assert.deepEqual(await rules([review('- None\n- Keep does not store the recipe.')]), ['review-fixes']);
  assert.deepEqual(await rules([review('- none.')]), []);
});

test('the proof needs a review of the merged head in two lists, and the newest one decides', async () => {
  const rules = async (comments: PullRequest['comments']) => (await gate({ comments })).rules;
  assert.deepEqual(await rules([]), ['review']);
  assert.deepEqual(await rules([review('None', 'e653962d1111')]), ['review-head']);
  assert.deepEqual(await rules([review('')]), ['review-lists']);
  assert.deepEqual(await rules([review('None', HEAD, '2026-12-28T05:00:00Z', '')]), ['review-lists']);
  assert.deepEqual(await rules([{ createdAt: '2026-12-28T05:00:00Z', body: `## Proof review\nVerdict: PASS\nHead: ${HEAD}\nAll good.` }]), ['review-lists']);
  assert.deepEqual(await rules([review('- Broken.', HEAD, '2026-12-28T06:00:00Z'), review()]), ['review-fixes']);
  assert.deepEqual(await rules([review('- Broken.', HEAD, '2026-12-28T04:00:00Z'), review()]), []);
});

const commit = (sha: string, ...parents: string[]) => ({ sha, parents });
const push = (sha: string, hour: number) => ({ sha, at: `2026-12-28T0${hour}:00:00Z` });
/** A first push before the review at 05:00, then three fixes and a merge of main. */
const HISTORY = {
  commits: [commit('a', 'main0'), commit('b', 'a'), commit('c', 'b'), commit('d', 'c'), commit('m', 'd', 'main1')],
  pushes: [push('a', 4), push('b', 6), push('c', 7), push('d', 8), push('m', 9), push('m', 9)],
};

test('more than two fix pushes after the first review need a saved design review', async () => {
  assert.equal(fixPushes(HISTORY.pushes, HISTORY.commits, '2026-12-28T05:00:00Z'), 3);
  assert.equal(fixPushes(HISTORY.pushes, HISTORY.commits, '2026-12-28T06:30:00Z'), 2);
  // One push of three commits is one fix push, and a commit rewritten away still counts.
  assert.equal(fixPushes([push('a', 4), push('d', 6)], HISTORY.commits, '2026-12-28T05:00:00Z'), 1);
  assert.equal(fixPushes([push('gone', 6)], HISTORY.commits, '2026-12-28T05:00:00Z'), 1);
  const refused = await gate({}, { pushed: HISTORY });
  assert.deepEqual([refused.exit, refused.rules], [1, ['design-review']], refused.text);
  assert.match(refused.text, /3 fix pushes followed the first review/);
  assert.equal((await gate({}, { pushed: { ...HISTORY, pushes: HISTORY.pushes.slice(0, 3) } })).exit, 0);
  const saved = { createdAt: '2026-12-28T10:00:00Z', body: '## Design review\nThe gate stays; the retry loop goes.' };
  assert.equal((await gate({ comments: [review(), saved] }, { pushed: HISTORY })).exit, 0);
  const empty = { ...saved, body: '## Design review\n<!-- to do -->' };
  assert.deepEqual((await gate({ comments: [review(), empty] }, { pushed: HISTORY })).rules, ['design-review']);
});

test('the pushes are the CI runs of the branch, with the pull request’s own commits', async () => {
  const asked: string[] = [];
  const found = await pushes(pull(), async args => {
    asked.push(args[1]);
    return args[1].includes('/runs?') ? { workflow_runs: [{ head_sha: 'a', created_at: 'x' }] } : [{ sha: 'a', parents: [{ sha: 'p' }] }];
  });
  assert.deepEqual(found, { pushes: [{ sha: 'a', at: 'x' }], commits: [{ sha: 'a', parents: ['p'] }] });
  assert.deepEqual(asked, ['repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=t3%2Fclose-card-gate&event=pull_request&per_page=100', 'repos/{owner}/{repo}/pulls/900/commits?per_page=100&page=1']);
});

test('the card’s pull request is the latest merged one that names it', async () => {
  const mention = pull({ number: 1, title: 'other', headRefName: 'x', body: 'follows JUL-507' });
  const tenfold = pull({ number: 2, title: 'other (JUL-5070)', headRefName: 'x', body: '' });
  const none = world({ pulls: [mention, tenfold, pull({ number: 3, mergedAt: null })] });
  assert.equal(await run(['JUL-507', '--check'], none.deps), 1);
  assert.deepEqual(none.logged[0].rules, ['no-pull']);
  const two = world({ pulls: [pull({ number: 4, mergedAt: '2026-12-20T00:00:00Z' }), pull({ number: 5, body: 'nothing' })] });
  assert.equal(await run(['JUL-507', '--check'], two.deps), 1);
  assert.equal(two.logged[0].pr, 5);
});

test('a proof for another card is refused', async () => {
  assert.deepEqual((await gate({ body: body({ card: 'JUL-1' }) })).rules, ['wrong-card']);
});

test('closing posts the proof with its review once, then marks the card Complete', async () => {
  const here = world();
  assert.equal(await run(['JUL-507'], here.deps), 0, here.text());
  assert.equal(here.comments.length, 1);
  for (const part of [HEAD, 'Why this proves it is done', 'Not proven', `${shot} ${LIVE}/recipes ${SHORT}`, observed, 'Proof review', 'Suggestions for Todd']) assert.ok(here.comments[0].includes(part), part);
  // Printed too, for Todd.
  assert.ok(here.text().includes(here.comments[0]));
  assert.deepEqual(here.moves, ['done']);
  assert.equal(await run(['JUL-507'], here.deps), 0);
  assert.deepEqual([here.comments.length, here.moves.length], [1, 1]);
});

test('a refused card is never touched in Linear', async () => {
  const here = world({ pulls: [pull({ body: 'nothing' })] });
  assert.equal(await run(['JUL-507'], here.deps), 1);
  assert.deepEqual([here.comments, here.moves], [[], []]);
});

test('when Linear cannot be written it says the card is not closed and ends 2', async () => {
  const here = world({ linearDown: true });
  assert.equal(await run(['JUL-507'], here.deps), 2);
  assert.match(here.text(), /NOT CLOSED.*no LINEAR_API_KEY/);
  assert.equal(here.logged.at(-1)!.verdict, 'NOT CLOSED');
});

test('when GitHub cannot be read nothing passes', async () => {
  for (const args of [['JUL-507'], ['--pr', '900']]) {
    const here = world({ githubDown: true });
    assert.equal(await run(args, here.deps), 2);
    assert.match(here.text(), /COULD NOT CHECK/);
  }
});

test('--pr checks one pull request against its own card line', async () => {
  const here = world();
  assert.equal(await run(['--pr', '900'], here.deps), 0, here.text());
  assert.deepEqual([here.comments, here.moves], [[], []]);
});

test('the audit lists Complete cards with no evidence comment, and reopens only when asked', async () => {
  const bare = { completed: ['JUL-9'], card: { stateType: 'completed', comments: ['Looks done to me.'] } };
  const found = world(bare);
  assert.equal(await run(['--audit'], found.deps), 1);
  assert.match(found.text(), /NO EVIDENCE {2}JUL-9[\s\S]*1 Complete card\(s\) read, 1 without evidence: JUL-9, 0 not checked/);
  assert.deepEqual([found.moves, found.comments.length], [[], 1]);
  const reopened = world(bare);
  assert.equal(await run(['--audit', '--reopen', '--cards', 'JUL-9'], reopened.deps), 1);
  assert.deepEqual(reopened.moves, ['doing']);
  assert.match(reopened.comments[1], /Reopened by the proof audit/);
  // What closing leaves on the card is what the audit looks for.
  const closed = world();
  assert.equal(await run(['JUL-507'], closed.deps), 0, closed.text());
  assert.equal(await run(['--audit', '--cards', 'JUL-507'], closed.deps), 0, closed.text());
});

test('an audit that could not read ends 2, never "all proven"', async () => {
  const down = world({ linearDown: true });
  assert.equal(await run(['--audit'], down.deps), 2);
  assert.match(down.text(), /COULD NOT AUDIT/);
  const card = world();
  const linear = await card.deps.linear();
  card.deps.linear = async () => ({ ...linear, card: async () => { throw new Error('Linear answered 500'); } });
  assert.equal(await run(['--audit', '--cards', 'JUL-507'], card.deps), 2);
  assert.match(card.text(), /1 Complete card\(s\) read, 0 without evidence, 1 not checked/);
});

test('a command it does not understand ends 2, is logged, and never reaches Linear', async () => {
  const commands = [[], ['507'], ['JUL-507', '--force'], ['--pr', 'x'], ['--audit', '--days', '0'], ['--audit', '--reopen'],
    ['--audit', '--reopen', '--cards'], ['--audit', '--cards', '--reopen'], ['--audit', '--reopen', '--cards', ''], ['--audit', '--reopen', '--cards', 'JUL-9,'], ['--audit', '--cards']];
  for (const args of commands) {
    const here = world({ completed: ['JUL-9'] });
    let asked = 0;
    const linear = here.deps.linear;
    here.deps.linear = () => { asked += 1; return linear(); };
    assert.equal(await run(args, here.deps), 2, args.join(' '));
    assert.deepEqual([asked, here.moves, here.comments], [0, [], []], args.join(' '));
    assert.deepEqual(here.logged.map(entry => entry.rules), [['usage']], args.join(' '));
  }
});

test('a card that could not be reopened is logged', async () => {
  const here = world({ card: { stateType: 'completed' } });
  const linear = await here.deps.linear();
  here.deps.linear = async () => ({ ...linear, move: async () => { throw new Error('Linear answered 500'); } });
  assert.equal(await run(['--audit', '--reopen', '--cards', 'JUL-507'], here.deps), 1);
  assert.deepEqual([here.logged.at(-1)!.verdict, here.logged.at(-1)!.why], ['NOT REOPENED', 'Linear answered 500']);
});

test('nothing of an unmerged pull request is run', async () => {
  const ran: string[] = [];
  const fix = { title: 'fix: keep (JUL-507)', body: body({ recurrence: '- lib/keep.test.ts :: keeps the recipe' }), mergedAt: null };
  const here = world({ pulls: [pull(fix)], check: () => { ran.push('test'); return { ok: true, why: '' }; } });
  assert.equal(await run(['--pr', '900'], here.deps), 1, here.text());
  assert.deepEqual([here.logged[0].rules, ran], [['not-merged'], []]);
});

test('the gate runs only a merge commit that is on main, with an empty home folder', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'close-card-main-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.invalid', '-c', 'user.name=a', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) await writeFile(join(repo, name), content);
    git('add', '-A');
    git('commit', '-qm', 'x');
    return git('rev-parse', 'HEAD');
  };
  const seen = join(repo, '..', `${repo.split('/').at(-1)}.home`);
  t.after(() => rm(seen, { force: true }));
  const check = (value: number) => `import assert from 'node:assert';\nimport { writeFileSync } from 'node:fs';\nimport { test } from 'node:test';\nimport { value } from './value.mjs';\nwriteFileSync(${JSON.stringify(seen)}, process.env.HOME);\ntest('holds', () => assert.equal(value, ${value}));\n`;
  git('init', '-q', '-b', 'main');
  await commit({ 'value.mjs': 'export const value = 1;\n' });
  git('checkout', '-qb', 'side');
  const unmerged = await commit({ 'value.mjs': 'export const value = 2;\n', 'value.test.mjs': check(2) });
  await assert.rejects(runMerged(repo, unmerged, { path: 'value.test.mjs', name: 'holds' }, 'main'), /is not on main, so none of it was run/);
  await assert.rejects(readFile(seen), /ENOENT/);
  git('checkout', '-q', 'main');
  const merged = await commit({ 'value.mjs': 'export const value = 2;\n', 'value.test.mjs': check(2) });
  const result = await runMerged(repo, merged, { path: 'value.test.mjs', name: 'holds' }, 'main');
  assert.equal(result.ok, true, result.why);
  const home = await readFile(seen, 'utf8');
  assert.ok(home !== process.env.HOME && /julia-proof-home-/.test(home), home);
});

test('a bug fix must name a test the gate can run, and the gate’s own run decides', async () => {
  const named = (lines: string) => ({ title: 'fix(import): keep it (JUL-507)', body: body({ recurrence: lines }) });
  const good = '- lib/keep.test.ts :: keeps the recipe';
  const ran: string[] = [];
  const passed = await gate(named(good), { check: check => { ran.push(`${check.path} :: ${check.name}`); return { ok: true, why: 'red' }; } });
  assert.equal(passed.exit, 0, passed.text);
  assert.deepEqual(ran, ['lib/keep.test.ts :: keeps the recipe']);
  const rules = async (lines: string, options: World = {}) => (await gate(named(lines), options)).rules;
  assert.deepEqual(await rules('Not a bug fix'), ['recurrence']);
  assert.deepEqual(await rules(''), ['recurrence']);
  assert.deepEqual(await rules('- lib/keep.test.ts'), ['recurrence']);
  assert.deepEqual(await rules('- scripts/check-lockfiles.mjs'), ['recurrence']);
  assert.deepEqual(await rules(good, { repo: () => null }), ['recurrence']);
  assert.deepEqual(await rules(good.replace('keeps the recipe', 'no such test')), ['recurrence']);
  assert.deepEqual(await rules(`${good}\n- AGENTS.md`), ['recurrence']);
  assert.deepEqual(await rules(good, { check: () => ({ ok: false, why: 'still passes with the fix put back' }) }), ['red']);
  const down = await gate(named(good), { check: () => { throw new Error('no such commit'); } });
  assert.deepEqual([down.exit, down.unsure], [2, ['recurrence-unchecked']]);
  assert.deepEqual((await gate({ headRefName: 'fix/keep' })).rules, ['recurrence']);
});

test('the gate’s own run: the test passes at the head and fails with the fix put back', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'close-card-repo-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.invalid', '-c', 'user.name=a', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) await writeFile(join(repo, name), content);
    git('add', '-A');
    git('commit', '-qm', 'x');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  const base = await commit({ 'add.mjs': 'export const add = (a, b) => a - b;\n' });
  const head = await commit({
    'add.mjs': 'export const add = (a, b) => a + b;\n',
    'add.test.mjs': "import assert from 'node:assert';\nimport { test } from 'node:test';\nimport { add } from './add.mjs';\ntest('adds', () => assert.equal(add(2, 2), 4));\ntest('is a function', () => assert.ok(add));\n",
  });
  const answer = async (name: string, from = head) => {
    const result = await runAtBase(repo, from, base, { path: 'add.test.mjs', name });
    return [result.ok, result.why];
  };
  assert.deepEqual(await answer('adds'), [true, 'passes at the head and fails with the fix put back']);
  assert.deepEqual(await answer('is a function'), [false, 'still passes with the fix put back, so it would not catch this bug']);
  assert.deepEqual(await answer('no such test'), [false, 'ran no test of that name']);
  // Red for another reason than the named assertion is no red: the file does not load, or the test throws.
  const extra = await commit({
    'add.mjs': 'export const add = (a, b) => a + b;\nexport const twice = a => a * 2;\n',
    'twice.test.mjs': "import assert from 'node:assert';\nimport { test } from 'node:test';\nimport { twice } from './add.mjs';\ntest('doubles', () => assert.equal(twice(2), 4));\n",
    'thrown.test.mjs': "import assert from 'node:assert';\nimport { test } from 'node:test';\nimport * as sums from './add.mjs';\ntest('doubles', () => assert.equal(sums.twice(2), 4));\n",
  });
  for (const path of ['twice.test.mjs', 'thrown.test.mjs']) {
    const result = await runAtBase(repo, extra, base, { path, name: 'doubles' });
    assert.deepEqual([result.ok, /own assertion/.test(result.why)], [false, true], `${path}: ${result.why}`);
  }
  const broken = await commit({ 'add.mjs': 'export const add = () => 0;\n' });
  assert.deepEqual(await answer('adds', broken), [false, 'fails at the merged commit']);
});

test('proof-run records a clean checkout’s run, and refuses anything else', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'proof-run-repo-'));
  const out = await mkdtemp(join(tmpdir(), 'proof-run-out-'));
  t.after(() => Promise.all([repo, out].map(path => rm(path, { recursive: true, force: true }))));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=a@b.invalid', '-c', 'user.name=a', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  await writeFile(join(repo, 'say.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2], 'seen');\nconsole.log('hello');\n");
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  t.mock.method(process.stdout, 'write', () => true);
  const file = join(out, 'seen.txt');
  const made = await record(['node', 'say.mjs', file], { out, files: [file], cwd: repo });
  const run = JSON.parse(await readFile(made.path, 'utf8'));
  assert.deepEqual([made.exit, run.head, run.output, run.files], [0, git('rev-parse', 'HEAD'), 'hello\n', [{ path: file, sha256: sha256('seen') }]]);
  await writeFile(join(out, 'old.txt'), 'earlier');
  await utimes(join(out, 'old.txt'), new Date(0), new Date(0));
  await assert.rejects(record(['node', 'say.mjs', file], { out, files: [join(out, 'old.txt')], cwd: repo }), /was not written by this run/);
  // A folder: what this run wrote in it, and nothing left from earlier.
  const listing = await record(['node', 'say.mjs', file], { out, files: [out], cwd: repo });
  const recorded = JSON.parse(await readFile(listing.path, 'utf8')).files.map((one: { path: string }) => one.path);
  assert.ok(recorded.includes(file) && !recorded.includes(join(out, 'old.txt')), recorded.join());
  await assert.rejects(record(['cat', file], { out, files: [], cwd: repo }), /repository script/);
  await writeFile(join(repo, 'say.mjs'), 'changed');
  await assert.rejects(record(['node', 'say.mjs', file], { out, files: [], cwd: repo }), /uncommitted changes/);
});

async function ci(description: string | null, { type = 'User', status = 200, event = 'pull_request', title = 'feat: x' } = {}) {
  const path = join(folder, 'event.json');
  await writeFile(path, JSON.stringify({ pull_request: { number: 7 } }));
  const said: string[] = [];
  const exit = await checkProof({
    env: { GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: path, GITHUB_REPOSITORY: 'a/b', GITHUB_TOKEN: 't' } as unknown as NodeJS.ProcessEnv,
    fetchImpl: (async () => Response.json({ body: description, title, head: { sha: HEAD }, user: { type } }, { status })) as typeof fetch,
    say: line => said.push(line),
  });
  return { exit, text: said.join('\n') };
}

test('the pull request check fails a description without a complete Proof', async () => {
  assert.equal((await ci(body())).exit, 0);
  for (const description of [null, 'Just words.', body({ notProven: '' })]) {
    const result = await ci(description);
    assert.equal(result.exit, 1);
    assert.match(result.text, /::error title=Proof section::/);
  }
  assert.match((await ci(body({ notProven: '' }))).text, /\[not-proven\]/);
  const stale = await ci(body({ head: '88aa58cbf2af31b036dbe7c9d351b2d800d1ad48' }));
  assert.equal(stale.exit, 1);
  assert.match(stale.text, /\[head-mismatch\].*88aa58cb/);
  assert.equal((await ci('bumps x', { type: 'Bot' })).exit, 0);
  assert.equal((await ci(null, { event: 'push' })).exit, 0);
  assert.equal((await ci(body(), { status: 500 })).exit, 1);
  assert.match((await ci(body(), { title: 'fix: x' })).text, /\[recurrence\]/);
  const gone = body({ recurrence: '- lib/no-such.test.ts :: x' });
  assert.match((await ci(gone, { title: 'fix: x' })).text, /lib\/no-such.test.ts does not exist/);
  assert.equal((await ci(body({ recurrence: '- scripts/close-card.test.ts :: each missing part' }), { title: 'fix: x' })).exit, 0);
});

test('the pull request template is refused until it is filled in', async () => {
  const { readFile } = await import('node:fs/promises');
  const template = await readFile(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
  const result = await ci(template);
  assert.equal(result.exit, 1);
  for (const rule of ['card', 'head', 'action', 'evidence', 'made-by', 'why', 'not-proven', 'observability', 'recurrence']) assert.ok(result.text.includes(`[${rule}]`), rule);
});
