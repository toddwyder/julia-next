import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { onlyAdds, reachesHousehold } from './card-run-plan.ts';
import { doneList } from './done-plan.ts';
import { guard, mergeProblems, run, type Deps, type Pull } from './may-auto-merge.ts';

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const BODY = '## Proof\n### Failures reported\nNone can fail.\n### Not proven\nNothing else.';

const review = (fixes = 'None', sha = HEAD.slice(0, 8), createdAt = '2026-12-30T01:00:00Z', association = 'COLLABORATOR') => ({
  body: `## Proof review\nReviewed commit: \`${sha}\`\n### Fixes within the approved sentence\n${fixes}\n### Suggestions for Todd\nNone`,
  createdAt, association,
});

const pull = (over: Partial<Pull> = {}): Pull => ({
  state: 'OPEN', isDraft: false, baseRefName: 'main', headRefOid: HEAD, headRefName: 't3/jul-1', title: 'fix: a thing (JUL-1)',
  body: BODY, autoMerge: false, bot: false, files: ['scripts/observe.ts'], comments: [review()], checks: [{ name: 'checks', passed: true }], ...over,
});

const refuses = (over: Partial<Pull>, reason: RegExp) => assert.match(mergeProblems(pull(over)).join('\n'), reason);

test('a clean review of the head, a filled Proof section and green checks may merge', () => {
  assert.deepEqual(mergeProblems(pull()), []);
});

test('it refuses a head the newest review did not read', () => {
  refuses({ headRefOid: 'ffffffff00000000' }, /the head is now ffffffff/);
  refuses({ comments: [review(), review('None', '0123456789ab', '2026-12-30T02:00:00Z')] }, /read 01234567/);
  refuses({ comments: [{ ...review(), body: review().body.replace(/Reviewed commit.*\n/, '') }] }, /no "Reviewed commit/);
  refuses({ comments: [] }, /No "## Proof review"/);
});

test('it refuses open fixes, and counts no comment from a stranger to this public repository', () => {
  refuses({ comments: [review('- The button does nothing.')] }, /asks for fixes/);
  refuses({ comments: [review('None', HEAD, '2026-12-30T01:00:00Z', 'NONE')] }, /No "## Proof review"/);
  assert.deepEqual(mergeProblems(pull({ comments: [review(), review('- Block it.', HEAD, '2026-12-30T02:00:00Z', 'NONE')] })), []);
});

test('it refuses an empty Proof section, a failed or missing check and a closed or draft pull request', () => {
  refuses({ body: '' }, /no "## Proof" section/);
  refuses({ checks: [{ name: 'checks', passed: true }, { name: 'web', passed: false }] }, /Not green: web/);
  refuses({ checks: [] }, /has not reported/);
  refuses({ state: 'MERGED' }, /merged/);
  refuses({ isDraft: true }, /draft/);
  refuses({ baseRefName: 'other' }, /not main/);
});

test('it refuses a change to firestore.rules and JUL-511 step 4, and no other step', () => {
  refuses({ files: ['firestore.rules'] }, /firestore\.rules/);
  refuses({ title: 'feat(release): the release check (JUL-511 step 4)' }, /step 4/);
  refuses({ headRefName: 't3/jul-511-step4-release' }, /step 4/);
  assert.deepEqual(mergeProblems(pull({ title: 'feat: a test Julia (JUL-511 step 2)', headRefName: 't3/jul-511-step2-site' })), []);
});

function deps(found: Pull | Error, over: Partial<Deps> = {}) {
  const calls: string[] = [];
  return {
    calls,
    doneList: async (card: string) => { calls.push(`card ${card}`); return DONE; },
    pull: async () => { if (found instanceof Error) throw found; return found; },
    enable: async (number: number, head: string) => { calls.push(`enable ${number} ${head}`); },
    disable: async (number: number) => { calls.push(`disable ${number}`); },
    report: async (stage: string) => { calls.push(`report ${stage}`); },
    say: () => {},
    ...over,
  };
}

test('--enable asks for the reviewed commit only, and never when it may not', async () => {
  const may = deps(pull());
  assert.equal(await run(['7', '--enable'], may), 0);
  assert.deepEqual(may.calls, [`enable 7 ${HEAD}`]);
  const not = deps(pull({ comments: [] }));
  assert.equal(await run(['7', '--enable'], not), 1);
  assert.deepEqual(not.calls, []);
});

test('--revoke switches auto-merge off for an unreviewed head and leaves a cleared one on', async () => {
  const pushed = deps(pull({ autoMerge: true, headRefOid: 'ffffffff00000000', checks: [] }));
  assert.equal(await run(['7', '--revoke'], pushed), 0);
  assert.deepEqual(pushed.calls, ['disable 7']);
  // Checks still running are no reason to switch it off.
  const cleared = deps(pull({ autoMerge: true, checks: [{ name: 'checks', passed: false }] }));
  assert.equal(await run(['7', '--revoke'], cleared), 0);
  assert.deepEqual(cleared.calls, []);
});

test('a failure to read or to switch off is reported and ends 2, even when the report fails', async () => {
  const unread = deps(new Error('GitHub answered 502'));
  assert.equal(await run(['7'], unread), 2);
  assert.deepEqual(unread.calls, ['report auto-merge-read']);
  const stuck = deps(pull({ autoMerge: true, comments: [] }), {
    disable: async () => { throw new Error('refused'); },
    report: async () => { throw new Error('no token'); },
  });
  assert.equal(await run(['7', '--revoke'], stuck), 2);
});

const event = (sha: string) => ({ pull_request: { number: 7, head: { sha } } });

test('the guard fails only an uncleared head with auto-merge on, and leaves a bot alone', async () => {
  const unreviewed = { autoMerge: true, comments: [] };
  const on = deps(pull(unreviewed));
  assert.equal(await guard(event(HEAD), on), 1);
  assert.deepEqual(on.calls, []);
  assert.equal(await guard(event(HEAD), deps(pull({ ...unreviewed, autoMerge: false }))), 0);
  assert.equal(await guard(event(HEAD), deps(pull({ ...unreviewed, bot: true }))), 0);
  assert.equal(await guard(event(HEAD), deps(pull({ autoMerge: true }))), 0);
});

test('the guard judges the commit its run was started by, when GitHub still answers with the one before', async () => {
  // The pushed commit is unreviewed; the answer is the head before it, which its review clears.
  const stale = pull({ autoMerge: true });
  assert.equal(await guard(event('f'.repeat(40)), deps(stale)), 1);
});

const DONE = doneList(['## Done list\nWritten by the Chief of Staff, 1 January.\n1. The page says the sentence.\n2. No other note gets out.']);
const yes = (lines = ['1. the preview, /settings/voice', '2. the run on a made-up account'], sha = HEAD, by = 'Written by the Chief of Staff, 1 January.', association = 'COLLABORATOR') =>
  ({ body: ['## Release yes', by, `Commit: \`${sha}\``, ...lines].join('\n'), createdAt: '2026-12-30T03:00:00Z', association });
const household = (over: Partial<Pull> = {}) => pull({ files: ['app/page.tsx'], comments: [review(), yes()], ...over });
const saysNo = (comments: Pull['comments'], reason: RegExp) => assert.match(mergeProblems(household({ comments: [review(), ...comments] }), DONE).join('\n'), reason);

test('a change that reaches the household needs the Chief of Staff’s yes to its head, sentence by sentence', () => {
  assert.deepEqual(mergeProblems(household(), DONE), []);
  saysNo([], /no "## Release yes"/);
  saysNo([yes(undefined, undefined, undefined, 'NONE')], /no "## Release yes"/);
  saysNo([yes(undefined, 'f'.repeat(40))], /names ffffffff; the head is now a1b2c3d4/);
  saysNo([yes(undefined, HEAD.slice(0, 8))], /no line "Commit/);
  saysNo([yes(undefined, HEAD, 'Agreed.')], /Written by the Chief of Staff/);
  saysNo([yes(['1. the preview'])], /no line "2\. .*No other note gets out/);
  assert.match(mergeProblems(household()).join('\n'), /names no card/);
  assert.match(mergeProblems(household(), doneList([])).join('\n'), /no "## Done list"/);
  for (const files of [['firestore.rules'], ['scripts/keep/helper.py'], ['scripts/keep-sync.ts'], ['package.json']]) {
    assert.match(mergeProblems(household({ files, comments: [review()] }), DONE).join('\n'), /Release yes/, files[0]);
  }
  // A change to the tools alone needs none.
  assert.deepEqual(mergeProblems(pull({ files: ['scripts/observe.ts', 'AGENTS.md', 'scripts/keep-sync.test.ts'] })), []);
});

test('--enable counts the card’s sentences, and --revoke takes auto-merge off a head the yes does not name', async () => {
  const may = deps(household());
  assert.equal(await run(['7', '--enable'], may), 0);
  assert.deepEqual(may.calls, ['card JUL-1', `enable 7 ${HEAD}`]);
  const stale = deps(household({ autoMerge: true, comments: [review(), yes(undefined, 'f'.repeat(40))] }));
  assert.equal(await run(['7', '--revoke'], stale), 0);
  assert.deepEqual(stale.calls, ['disable 7']);
  const named = deps(household({ autoMerge: true }));
  assert.equal(await run(['7', '--revoke'], named), 0);
  assert.deepEqual(named.calls, []);
});

test('a change that only adds development packages or scripts needs no yes, and any other does', () => {
  const was = [readFileSync('package.json', 'utf8'), readFileSync('pnpm-lock.yaml', 'utf8')];
  const added = was[1].replace('    devDependencies:\n', "$&      zz-tool:\n        specifier: 1.0.0\n        version: 1.0.0\n") + '\n  zz-tool@1.0.0: {}\n';
  const after = (change: (manifest: any) => void, lock = added) => {
    const manifest = JSON.parse(was[0]);
    change(manifest);
    return onlyAdds(was, [JSON.stringify(manifest), lock]);
  };
  assert.equal(after(one => { one.devDependencies['zz-tool'] = '1.0.0'; one.scripts['zz:run'] = 'zz'; }), true);
  for (const change of [
    (one: any) => { one.scripts.build = 'x'; }, (one: any) => { one.scripts.lint = 'x'; }, (one: any) => { one.scripts.postbuild = 'x'; },
    (one: any) => { one.devDependencies.typescript = '0'; }, (one: any) => { delete one.devDependencies.typescript; },
    (one: any) => { one.dependencies['zz-tool'] = '1.0.0'; }, (one: any) => { one.pnpm.overrides['zz-tool'] = '1.0.0'; },
  ]) assert.equal(after(change), false, String(change));
  // An entry that stood and changed, in the lockfile alone.
  assert.equal(after(() => {}, added.replace(/integrity: sha512-./, 'integrity: sha512-!')), false);
  assert.equal(after(() => {}, added.replace(/(\n      next:\n        specifier: .*\n        version: )1/, '$19')), false);
  const files = ['package.json', 'pnpm-lock.yaml'];
  assert.deepEqual(mergeProblems(pull({ files, shipsSame: true })), []);
  assert.match(mergeProblems(household({ files, comments: [review()] }), DONE).join('\n'), /Release yes/);
  assert.match(mergeProblems(household({ files: [...files, 'app/page.tsx'], shipsSame: true, comments: [review()] }), DONE).join('\n'), /Release yes/);
});

// Started for real, with a stand-in GitHub and no keys, as far as asking Linear for the card.
// When the modules it loads on the way import each other, node stops with exit 13 and says nothing.
test('the command answers for a household change whose title names a card', t => {
  const dir = mkdtempSync(join(tmpdir(), 'julia-may-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const view = { state: 'OPEN', isDraft: false, baseRefName: 'main', headRefOid: HEAD, headRefName: 't3/jul-1', title: 'fix: a thing (JUL-1)', body: BODY, statusCheckRollup: [] };
  const gh = `#!/bin/sh
case "$*" in
  "pr view"*) cat <<'END'
${JSON.stringify(view)}
END
  ;;
  *files*) echo '[[{"filename":"app/page.tsx"}]]' ;;
  *) echo '[[]]' ;;
esac`;
  writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 });
  writeFileSync(join(dir, 'op'), '#!/bin/sh\necho "stand-in: no keys" >&2\nexit 1\n', { mode: 0o755 });
  const ran = spawnSync(process.execPath, ['scripts/may-auto-merge.ts', '1'], { env: { NODE_ENV: 'test', HOME: dir, PATH: `${dir}:/bin` }, encoding: 'utf8', timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /COULD NOT CHECK.*"Julia Linear"/);
});

test('everything the voice sync imports counts as reaching the household', () => {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)'(\.[^']+)'/g)) walk(join(dirname(file), from));
  };
  for (const entry of ['keep-sync', 'keep-helper', 'keep-firestore']) walk(`scripts/${entry}.ts`);
  assert.ok(seen.has('scripts/backup-format.ts'));
  assert.deepEqual([...seen].filter(file => !reachesHousehold(file)), []);
});
