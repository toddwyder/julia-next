// What `pnpm close-card` must refuse, what it must let through, and what the pull request check
// fails. Run with: node --test scripts/close-card.test.ts
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { run as checkProof } from './check-proof.ts';
import { run, type Deps, type LinearCard, type PullRequest } from './close-card.ts';

const HEAD = 'c9eb0511bb566394e96163fce99238d0b5203b54';
const SHORT = HEAD.slice(0, 8);
let folder: string;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'close-card-test-'));
  await writeFile(join(folder, `${SHORT}-run.txt`), 'ok 1 - kept');
  await writeFile(join(folder, 'inside.txt'), `commit ${HEAD}\nok`);
  await writeFile(join(folder, 'other.txt'), 'commit e653962d1111\nok');
  await writeFile(join(folder, `${SHORT}-empty.txt`), '');
  await mkdir(join(folder, `${SHORT}-folder`));
});
after(() => rm(folder, { recursive: true, force: true }));

type Parts = Partial<Record<'card' | 'head' | 'action' | 'evidence' | 'madeBy' | 'why' | 'notProven' | 'observability' | 'recurrence', string>>;

function body(parts: Parts = {}) {
  const part = {
    card: 'JUL-507', head: HEAD,
    action: 'Pressed Keep on the live site in Chrome and saw the recipe in the Library.',
    evidence: `- ${folder}/${SHORT}-run.txt\n- [log](${folder}/inside.txt)\n- https://proof.example/${SHORT}/shot.png`,
    madeBy: '`pnpm smoke`',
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

const review = (verdict = 'PASS', head = HEAD, createdAt = '2026-12-28T05:00:00Z', words = 'Re-ran the journey and broke it; it went red.') =>
  ({ createdAt, body: `## Proof review\nVerdict: ${verdict}\nHead: ${head}\n${words}` });

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 900, title: 'feat: gate (JUL-507)', url: 'https://github.example/pull/900', body: body(),
  headRefName: 't3/close-card-gate', headRefOid: HEAD, mergedAt: '2026-12-28T04:56:18Z', comments: [review()], ...over,
});

type World = { repo?: (commit: string, path: string) => string | null; pulls?: PullRequest[]; web?: (url: string) => Response | Promise<Response>; card?: Partial<LinearCard>; linearDown?: boolean; githubDown?: boolean; completed?: string[] };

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
    repoFile: async (commit, path) => (options.repo ?? (() => "test('keeps the recipe', () => {})"))(commit, path),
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
  assert.equal(here.logged[0].evidence.length, 3);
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

test('evidence made at another commit than the merged head is refused', async () => {
  const stale = await gate({ body: body({ head: 'e653962d1111' }) });
  assert.deepEqual([stale.exit, stale.rules], [1, ['head-mismatch']]);
  const old = await gate({ body: body({ evidence: `- ${folder}/other.txt` }) });
  assert.deepEqual([old.exit, old.rules], [1, ['evidence-head']]);
  const link = await gate({ body: body({ evidence: '- https://proof.example/shot.png' }) });
  assert.deepEqual([link.exit, link.rules], [1, ['evidence-head']]);
});

test('a file that is missing, empty, a folder or not a full path is dead', async () => {
  for (const path of [`${folder}/${SHORT}-gone.txt`, `${folder}/${SHORT}-empty.txt`, `${folder}/${SHORT}-folder`, `e2e/${SHORT}.txt`]) {
    const result = await gate({ body: body({ evidence: `- ${path}` }) });
    assert.deepEqual([result.exit, result.rules], [1, ['dead-link']], path);
  }
});

test('a link that is gone is refused, wherever in the Proof it is written', async () => {
  const gone = (url: string) => new Response('page', { status: url.includes('old') ? 404 : 200 });
  const listed = await gate({ body: body({ evidence: `- https://proof.example/${SHORT}/old` }) }, { web: gone });
  assert.deepEqual([listed.exit, listed.rules], [1, ['dead-link']]);
  assert.match(listed.text, /answered 404/);
  const written = await gate({ body: body({ action: 'Drove https://proof.example/old today.' }) }, { web: gone });
  assert.deepEqual(written.rules, ['dead-link']);
  const nowhere = await gate({}, { web: () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  assert.deepEqual(nowhere.rules, ['dead-link']);
});

test('a link that could not be asked is not a pass and not the builder’s failure', async () => {
  for (const web of [() => new Response('', { status: 503 }), () => new Response('', { status: 403 }), () => { throw new Error('timed out'); }]) {
    const result = await gate({}, { web });
    assert.deepEqual([result.exit, result.rules, result.unsure], [2, [], ['link-unchecked']], result.text);
    assert.match(result.text, /^COULD NOT CHECK/);
  }
});

test('the proof needs a passing review of the merged head, and the newest one decides', async () => {
  const rules = async (comments: PullRequest['comments']) => (await gate({ comments })).rules;
  assert.deepEqual(await rules([]), ['review']);
  assert.deepEqual(await rules([review('FAIL')]), ['review-verdict']);
  assert.deepEqual(await rules([review('PASS', 'e653962d1111')]), ['review-head']);
  assert.deepEqual(await rules([review('PASS', HEAD, '2026-12-28T05:00:00Z', '')]), ['review-reasons']);
  assert.deepEqual(await rules([review('FAIL', HEAD, '2026-12-28T06:00:00Z'), review()]), ['review-verdict']);
  assert.deepEqual(await rules([review('FAIL', HEAD, '2026-12-28T04:00:00Z'), review()]), []);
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
  for (const part of [HEAD, 'Why this proves it is done', 'Not proven', `${SHORT}-run.txt`, 'Proof review', 'Verdict: PASS']) assert.ok(here.comments[0].includes(part), part);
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

test('the audit lists Complete cards without proof, and reopens only when asked', async () => {
  const pulls = [pull(), pull({ number: 2, title: 'x (JUL-9)', headRefName: 'x', body: 'nothing' })];
  const listed = world({ pulls, completed: ['JUL-507', 'JUL-9'], card: { stateType: 'completed' } });
  assert.equal(await run(['--audit'], listed.deps), 1);
  assert.match(listed.text(), /2 Complete card\(s\) read, 1 without proof: JUL-9, 0 not checked/);
  assert.deepEqual(listed.moves, []);
  const reopened = world({ pulls, completed: ['JUL-9'], card: { stateType: 'completed' } });
  assert.equal(await run(['--audit', '--reopen'], reopened.deps), 1);
  assert.deepEqual(reopened.moves, ['doing']);
  assert.match(reopened.comments[0], /Reopened by the proof audit/);
});

test('an audit that could not read ends 2, never "all proven"', async () => {
  const down = world({ linearDown: true });
  assert.equal(await run(['--audit'], down.deps), 2);
  assert.match(down.text(), /COULD NOT AUDIT/);
  const github = world({ githubDown: true });
  assert.equal(await run(['--audit', '--cards', 'JUL-507'], github.deps), 2);
  assert.match(github.text(), /1 Complete card\(s\) read, 0 without proof, 1 not checked/);
});

test('a command it does not understand ends 2', async () => {
  for (const args of [[], ['507'], ['JUL-507', '--force'], ['--pr', 'x'], ['--audit', '--days', '0']]) {
    assert.equal(await run(args, world().deps), 2, args.join(' '));
  }
});

test('a bug fix must name a check that exists, and show it red', async () => {
  const red = join(folder, `${SHORT}-red.txt`);
  const green = join(folder, `${SHORT}-green.txt`);
  await writeFile(red, '✖ keeps the recipe\nℹ fail 1');
  await writeFile(green, '✔ keeps the recipe\nℹ fail 0');
  const named = (lines: string) => ({ title: 'fix(import): keep it (JUL-507)', body: body({ recurrence: lines }) });
  const good = `- lib/keep.test.ts :: keeps the recipe\nRed when broken: ${red}`;
  const seen: string[][] = [];
  const passed = await gate(named(good), { repo: (commit, path) => { seen.push([commit, path]); return "test('keeps the recipe')"; } });
  assert.equal(passed.exit, 0, passed.text);
  assert.deepEqual(seen, [[HEAD, 'lib/keep.test.ts']]);
  const rules = async (lines: string, options: World = {}) => (await gate(named(lines), options)).rules;
  assert.deepEqual(await rules('Not a bug fix'), ['recurrence']);
  assert.deepEqual(await rules(''), ['recurrence']);
  assert.deepEqual(await rules(good, { repo: () => null }), ['recurrence']);
  assert.deepEqual(await rules(good.replace('keeps the recipe', 'no such test')), ['recurrence']);
  assert.deepEqual(await rules(good.replace('lib/keep.test.ts', 'AGENTS.md')), ['recurrence']);
  assert.deepEqual(await rules('- lib/keep.test.ts'), ['red']);
  assert.deepEqual(await rules(good.replace(red, green)), ['red']);
  assert.deepEqual(await rules(good.replace(red, `${red}.gone`)), ['dead-link']);
  const down = await gate(named(good), { repo: () => { throw new Error('GitHub did not answer'); } });
  assert.deepEqual([down.exit, down.unsure], [2, ['recurrence-unchecked']]);
  assert.deepEqual((await gate({ headRefName: 'fix/keep' })).rules, ['recurrence']);
});

async function ci(description: string | null, { type = 'User', status = 200, event = 'pull_request', title = 'feat: x' } = {}) {
  const path = join(folder, 'event.json');
  await writeFile(path, JSON.stringify({ pull_request: { number: 7 } }));
  const said: string[] = [];
  const exit = await checkProof({
    env: { GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: path, GITHUB_REPOSITORY: 'a/b', GITHUB_TOKEN: 't' } as unknown as NodeJS.ProcessEnv,
    fetchImpl: (async () => Response.json({ body: description, title, user: { type } }, { status })) as typeof fetch,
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
  assert.equal((await ci('bumps x', { type: 'Bot' })).exit, 0);
  assert.equal((await ci(null, { event: 'push' })).exit, 0);
  assert.equal((await ci(body(), { status: 500 })).exit, 1);
  assert.match((await ci(body(), { title: 'fix: x' })).text, /\[recurrence\]/);
  const gone = body({ recurrence: '- lib/no-such.test.ts\nRed when broken: /x' });
  assert.match((await ci(gone, { title: 'fix: x' })).text, /lib\/no-such.test.ts does not exist/);
  assert.equal((await ci(body({ recurrence: '- scripts/close-card.test.ts :: each missing part\nRed when broken: /x' }), { title: 'fix: x' })).exit, 0);
});

test('the pull request template is refused until it is filled in', async () => {
  const { readFile } = await import('node:fs/promises');
  const template = await readFile(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
  const result = await ci(template);
  assert.equal(result.exit, 1);
  for (const rule of ['card', 'head', 'action', 'evidence', 'made-by', 'why', 'not-proven', 'observability', 'recurrence']) assert.ok(result.text.includes(`[${rule}]`), rule);
});
