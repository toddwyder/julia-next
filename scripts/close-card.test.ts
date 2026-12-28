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
import { CHILD_VARIABLES } from './smoke.ts';
import { answeredBy, ciChecks, liveSmoke, SMOKE_VARIABLES, CI_COMMANDS, run, WORKFLOW, type Deps, type LinearCard, type PullRequest } from './close-card.ts';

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
  await writeFile(join(folder, 'run.run.json'), runRecord());
});

/** A run record as `pnpm proof-run` writes it, naming the two evidence files. */
function runRecord(over: Record<string, unknown> = {}) {
  const output = 'SMOKE PASSED';
  return JSON.stringify({
    record: 'julia-proof-run/1', head: HEAD, command: ['pnpm', 'smoke'], startedAt: '2026-12-28T05:00:00Z', exit: 0, output, outputSha256: sha256(output),
    files: [{ path: `${folder}/${SHORT}-run.txt`, sha256: sha256('ok 1 - kept') }, { path: `${folder}/inside.txt`, sha256: sha256(`commit ${HEAD}\nok`) }],
    ...over,
  });
}
after(() => rm(folder, { recursive: true, force: true }));

type Parts = Partial<Record<'card' | 'head' | 'action' | 'evidence' | 'madeBy' | 'why' | 'notProven' | 'observability' | 'recurrence', string>>;

function body(parts: Parts = {}) {
  const part = {
    card: 'JUL-507', head: HEAD,
    action: 'Pressed Keep on https://proof.example/recipes in Chrome and saw the recipe in the Library.',
    evidence: `- ${folder}/run.run.json\n- ${folder}/${SHORT}-run.txt\n- [log](${folder}/inside.txt)`,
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
  ({ createdAt, author: { login: 'reviewer' }, body: `## Proof review\nVerdict: ${verdict}\nHead: ${head}\n${words}` });

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 900, title: 'feat: gate (JUL-507)', url: 'https://github.example/pull/900', body: body(),
  headRefName: 't3/close-card-gate', headRefOid: HEAD, author: { login: 'builder' }, mergedAt: '2026-12-28T04:56:18Z', comments: [review()], ...over,
});

type World = { ci?: { name: string; status?: string; conclusion: string | null; workflow?: string; head?: string }[]; smoke?: () => { exit: number; detail: string }; smoked?: number[]; check?: (check: { path: string; name: string }) => { ok: boolean; why: string }; repo?: (commit: string, path: string) => string | null; pulls?: PullRequest[]; web?: (url: string) => Response | Promise<Response>; card?: Partial<LinearCard>; linearDown?: boolean; githubDown?: boolean; completed?: string[] };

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
    ciChecks: async () => (options.ci ?? [{ name: 'package-tests', conclusion: 'success' }, { name: 'browser-tests', conclusion: 'success' }]).map(one => ({ status: 'completed', workflow: WORKFLOW, head: HEAD, ...one })),
    liveSmoke: async pull => { options.smoked?.push(pull.number); return (options.smoke ?? (() => ({ exit: 0, detail: 'gate-report.txt' })))(); },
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
  assert.match(here.text(), /^PROVEN {2}JUL-507 {2}pull request #900, merged head c9eb0511\n {2}checked the gate ran the smoke/);
  assert.equal(here.logged[0].verdict, 'PROVEN');
  assert.equal(here.logged[0].at, 'Dec 27, 2026, 10:00 PM Pacific');
  assert.equal(here.logged[0].evidence.length, 3);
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

/** The gate's answer on a proof whose evidence is these files. */
const evidenced = (...files: string[]) => gate({ body: body({ evidence: files.map(file => `- ${file}`).join('\n') }) });

test('forged evidence is refused: a hand-written file, an edited record, a record of another run', async () => {
  const stale = await gate({ body: body({ head: 'e653962d1111' }) });
  assert.deepEqual([stale.exit, stale.rules], [1, ['head-mismatch']]);
  // A file that only says the commit, in its name and inside.
  const handmade = join(folder, `${SHORT}-handmade.txt`);
  await writeFile(handmade, `commit ${HEAD}\nall good`);
  assert.deepEqual((await evidenced(handmade)).rules, ['unrecorded', 'no-record']);
  assert.deepEqual((await evidenced(`${folder}/run.run.json`, handmade)).rules, ['unrecorded']);
  const forged = async (name: string, content: string) => {
    await writeFile(join(folder, `${name}.run.json`), content);
    return (await evidenced(join(folder, `${name}.run.json`))).rules;
  };
  assert.deepEqual(await forged('old', runRecord({ head: 'e653962d11112222333344445555666677778888' })), ['record']);
  assert.deepEqual(await forged('failed', runRecord({ exit: 1 })), ['record']);
  assert.deepEqual(await forged('edited', runRecord({ output: 'SMOKE PASSED really' })), ['record']);
  assert.deepEqual(await forged('cat', runRecord({ command: ['cat', handmade] })), ['record']);
  assert.deepEqual(await forged('eval', runRecord({ command: ['node', '-e', 'console.log(1)'] })), ['record']);
  assert.deepEqual(await forged('noscript', runRecord({ command: ['pnpm', 'no-such-script'] })), ['record']);
  assert.deepEqual(await forged('words', `commit ${HEAD}`), ['record']);
  await writeFile(join(folder, 'changed.txt'), 'edited after the run');
  await writeFile(join(folder, 'listing.run.json'), runRecord({ files: [{ path: `${folder}/changed.txt`, sha256: sha256('as written') }] }));
  assert.deepEqual((await evidenced(`${folder}/listing.run.json`, `${folder}/changed.txt`)).rules, ['record']);
});

test('a file that is missing, empty, a folder or not a full path is dead', async () => {
  for (const path of [`${folder}/${SHORT}-gone.txt`, `${folder}/${SHORT}-empty.txt`, `${folder}/${SHORT}-folder`, `e2e/${SHORT}.txt`]) {
    const result = await evidenced(`${folder}/run.run.json`, path);
    assert.deepEqual([result.exit, result.rules], [1, ['dead-link']], path);
  }
});

test('a link that is gone is refused, wherever in the Proof it is written', async () => {
  const gone = (url: string) => new Response('page', { status: url.includes('old') ? 404 : 200 });
  const listed = await gate({ body: body({ evidence: `- ${folder}/run.run.json\n- https://proof.example/${SHORT}/old` }) }, { web: gone });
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

test('the pull request’s author cannot pass or fail their own proof', async () => {
  const by = (login: string | undefined, verdict = 'PASS', createdAt = '2026-12-28T05:00:00Z') => ({ ...review(verdict, HEAD, createdAt), author: login ? { login } : null });
  const rules = async (comments: PullRequest['comments']) => (await gate({ comments })).rules;
  assert.deepEqual(await rules([by('builder')]), ['review-author']);
  assert.deepEqual(await rules([by(undefined)]), ['review-author']);
  assert.deepEqual(await rules([by('reviewer', 'FAIL'), by('builder', 'PASS', '2026-12-28T06:00:00Z')]), ['review-verdict']);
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
  assert.equal(await run(['--audit', '--reopen', '--cards', 'JUL-9'], reopened.deps), 1);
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
  const here = world({ pulls: [pull({ body: 'nothing' })], card: { stateType: 'completed' } });
  const linear = await here.deps.linear();
  here.deps.linear = async () => ({ ...linear, move: async () => { throw new Error('Linear answered 500'); } });
  assert.equal(await run(['--audit', '--reopen', '--cards', 'JUL-507'], here.deps), 1);
  assert.deepEqual([here.logged.at(-1)!.verdict, here.logged.at(-1)!.why], ['NOT REOPENED', 'Linear answered 500']);
});

test('a hand-written record does not close a card: the gate gets its own answer', async () => {
  const record = async (command: string[]) => {
    const path = join(folder, `by-hand-${command.join('-').replace(/\W+/g, '_')}.run.json`);
    await writeFile(path, runRecord({ command, files: [] }));
    return body({ evidence: `- ${path}` });
  };
  // Never ran: the record says it passed, the gate's own smoke says otherwise.
  const smoked: number[] = [];
  const never = world({ pulls: [pull({ body: await record(['pnpm', 'smoke']) })], smoked, smoke: () => ({ exit: 1, detail: 'FAIL keep' }) });
  assert.equal(await run(['JUL-507'], never.deps), 1, never.text());
  assert.deepEqual([never.logged[0].rules, never.moves, never.comments, smoked], [['unverified'], [], [], [900]]);
  const unable = await gate({ body: await record(['node', 'scripts/smoke.ts']) }, { smoke: () => ({ exit: 2, detail: 'no account' }) });
  assert.deepEqual([unable.exit, unable.unsure], [2, ['unverified']]);
  // A suite is answered by GitHub, not by the record.
  for (const [command, check] of [[['node', 'scripts/test-owners.mjs', '--run', 'local'], 'package-tests'], [['pnpm', '-s', 'test:e2e'], 'browser-tests']] as const) {
    const described = await record([...command]);
    const answer = async (ci: World['ci']) => { const found = await gate({ body: described }, { ci }); return [found.exit, found.rules, found.unsure]; };
    assert.deepEqual(await answer([{ name: check, conclusion: 'success' }]), [0, [], []]);
    assert.deepEqual(await answer([{ name: check, conclusion: 'failure' }]), [1, ['unverified'], []]);
    assert.deepEqual(await answer([{ name: check, conclusion: 'skipped' }]), [1, ['unverified'], []]);
    assert.deepEqual(await answer([]), [1, ['unverified'], []]);
    assert.deepEqual(await answer([{ name: check, status: 'in_progress', conclusion: null }]), [2, [], ['unverified']]);
  }
  assert.deepEqual(answeredBy(['pnpm', 'run', 'test:e2e', '--reporter=line']), 'browser-tests');
  // A narrower or different run than CI's is not what a green check says passed; nothing is run for it.
  for (const command of [['node', '--test', 'lib/x.test.ts'], ['node', '--test', '--test-name-pattern=nothing', 'lib/x.test.ts'], ['node', 'scripts/test-owners.mjs', '--run', 'server'], ['node', 'scripts/test-owners.mjs', '--plan'], ['pnpm', 'test:e2e', 'tests/one.e2e.ts'], ['pnpm', 'test:e2e', '--grep', 'x'], ['pnpm', 'smoke:other'], ['node', 'scripts/restore.ts'], ['node', 'scripts/smoke.ts', '--setup'], ['pnpm', 'restore']]) assert.equal(answeredBy(command), null, command.join(' '));
  const narrow = await gate({ body: await record(['node', '--test', 'lib/x.test.ts']) });
  assert.deepEqual([narrow.exit, narrow.rules], [1, ['unverified']], narrow.text);
});

test('the commands a GitHub check answers for are the ones that job runs', async () => {
  const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  for (const [job, command] of Object.entries(CI_COMMANDS)) {
    const [, body] = new RegExp(`^  ${job}:\\n((?:(?:    .*)?\\n)+)`, 'm').exec(workflow)!;
    assert.ok(body.split('\n').some(line => line.trim() === `run: ${command}`), `${job} does not run: ${command}`);
  }
});

test('a job of the same name from another workflow or commit does not answer, and Linear is not touched', async () => {
  const path = join(folder, 'suite.run.json');
  await writeFile(path, runRecord({ command: CI_COMMANDS['package-tests'].split(' '), files: [] }));
  for (const other of [{ workflow: '.github/workflows/other.yml' }, { head: 'e653962d11112222333344445555666677778888' }]) {
    const here = world({ pulls: [pull({ body: body({ evidence: `- ${path}` }) })], ci: [{ name: 'package-tests', conclusion: 'success', ...other }] });
    assert.equal(await run(['JUL-507'], here.deps), 1, here.text());
    assert.deepEqual([here.logged[0].rules, here.moves, here.comments], [['unverified'], [], []]);
  }
});

test('the jobs are those of the newest run of the CI workflow at that commit', async () => {
  const asked: string[] = [];
  const jobs = await ciChecks(HEAD, async args => {
    asked.push(args[1]);
    return args[1].includes('/workflows/')
      ? { workflow_runs: [{ id: 1, run_number: 4, path: WORKFLOW }, { id: 2, run_number: 9, path: WORKFLOW }] }
      : { jobs: [{ name: 'web', status: 'completed', conclusion: 'success', head_sha: HEAD }] };
  });
  assert.deepEqual(asked, [`repos/{owner}/{repo}/actions/workflows/ci.yml/runs?head_sha=${HEAD}&per_page=100`, 'repos/{owner}/{repo}/actions/runs/2/jobs?filter=latest&per_page=100']);
  assert.deepEqual(jobs, [{ name: 'web', status: 'completed', conclusion: 'success', workflow: WORKFLOW, head: HEAD }]);
});

test('the gate’s live smoke is given no token, password or emulator setting the shell holds', async t => {
  const held = { NEXT_PUBLIC_FIREBASE_EMULATOR: '1', NEXT_PUBLIC_AUTH_EMULATOR_HOST: '127.0.0.1:9', FIRESTORE_EMULATOR_HOST: '127.0.0.1:9', JULIA_TEST_PASSWORD: ['an', 'emulator', 'password'].join('-'), LINEAR_API_KEY: 'synthetic-linear', GH_TOKEN: 'synthetic-gh', AXIOM_TOKEN: 'synthetic-axiom', SOMETHING_ELSE: 'synthetic-other' };
  const before = Object.fromEntries(Object.keys(held).map(name => [name, process.env[name]]));
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  Object.assign(process.env, held);
  let given: Record<string, string> = {};
  const result = await liveSmoke(pull({ mergeCommit: { oid: HEAD } }), {
    send: (async () => Response.json({ commit: HEAD })) as typeof fetch,
    git: () => '',
    execute: (_file: string, _args: string[], options: { env: Record<string, string> }, done: (error: null, stdout: string) => void) => { given = options.env; done(null, 'report: r.txt'); },
  });
  assert.equal(result.exit, 0, result.detail);
  assert.equal(given.JULIA_SMOKE_COMMIT, HEAD);
  assert.deepEqual(Object.keys(held).filter(name => name in given), []);
  const allowed = [...CHILD_VARIABLES, ...SMOKE_VARIABLES, 'JULIA_VERIFY_URL', 'JULIA_SMOKE_COMMIT'];
  assert.deepEqual(Object.keys(given).filter(name => !allowed.includes(name)), []);
  assert.equal(given.PATH, process.env.PATH);
});

test('nothing of an unmerged pull request is run', async () => {
  const ran: string[] = [];
  const fix = { title: 'fix: keep (JUL-507)', body: body({ recurrence: '- lib/keep.test.ts :: keeps the recipe' }), mergedAt: null };
  const here = world({ pulls: [pull(fix)], check: () => { ran.push('test'); return { ok: true, why: '' }; }, smoked: [] });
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

test('the closure comment quotes the review that decided, never the author’s own', async () => {
  const mine = { ...review('FAIL', HEAD, '2026-12-28T09:00:00Z', 'AUTHOR-WORDS'), author: { login: 'builder' } };
  const here = world({ pulls: [pull({ comments: [review(), mine] })] });
  assert.equal(await run(['JUL-507'], here.deps), 0, here.text());
  assert.match(here.comments[0], /Verdict: PASS/);
  assert.doesNotMatch(here.comments[0], /AUTHOR-WORDS|Verdict: FAIL/);
  assert.match(here.comments[0], /Checked by the gate itself\n- the gate ran the smoke[\s\S]*Attached by the builder \(the gate did not make these\)/);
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
