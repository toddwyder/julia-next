// Every rule of `clean-server-scratch.ts` that removes something, and every reason it gives for not
// removing it, on real folders and git repositories. What GitHub answers is passed in as plain data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, type Stats } from 'node:fs';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { adminDir, age, fixture, git, head, write } from './clean-server-fixture.ts';
import { applyAndRecord } from './clean-server-clean.ts';
import { RUN_LOST_AFTER } from './disk-alert-plan.ts';
import { failuresSince } from './disk-state.ts';
import { testFolder } from './test-folder.ts';
import { encodePath, sessionPrefixes } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { isInstalling, isTempName, type Extras } from './clean-server-scratch.ts';
import { tick } from './disk-alert.ts';
import { DISPOSABLE, markDisposable, useJuliaTmp } from './julia-tmp.ts';

const DAY = 24;

/** The fixture with every extra rule on, over folders of its own. */
function extras(t: TestContext) {
  const f = fixture(t);
  const shared = join(f.base, 'shared-tmp');
  const logs = join(f.base, 'logs');
  const old = join(f.base, 'old', 'julia-scratch');
  for (const folder of [shared, logs, old, f.tmp]) mkdirSync(folder, { recursive: true });
  const pruned: string[] = [];
  const store = {
    folders: [f.main, join(f.base, 'no-such-folder')],
    lastPruned: (): number | undefined => Date.now(),
    pruned: () => { pruned.push('recorded'); },
    prune: (folder: string) => { pruned.push(folder); },
  };
  const t3State = join(f.base, 't3.sqlite');
  const db = new DatabaseSync(t3State);
  db.exec('CREATE TABLE projection_projects (project_id TEXT, workspace_root TEXT)');
  db.exec('CREATE TABLE projection_threads (thread_id TEXT, project_id TEXT)');
  db.exec('CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, project_id TEXT)');
  db.prepare('INSERT INTO projection_projects VALUES (?, ?), (?, ?)').run('julia', f.main, 'other', '/home/u/Moneypenny');
  /** A thread T3 knows of, in Julia's project or another. */
  const thread = (id: string, project = 'julia', table = 'projection_threads') => {
    db.prepare(`INSERT INTO ${table} VALUES (?, ?)`).run(id, project);
  };
  t.after(() => db.close());
  const more: Extras = { sharedTmp: [shared], logs, t3State, session: 'this-session', store };
  const config: Config = { ...f.config, oldScratch: old, extras: more };
  /** Lists and removes, with everything already as old as the test made it. */
  const run = (next: Config = config) => apply(next, plan(next));
  /** A file at `path`, the whole of `top` then untouched for `hours`. */
  const stale = (top: string, hours: number, file = 'file') => {
    write(join(top, file));
    age(top, hours);
    return top;
  };
  /** A temp folder Julia made to be thrown away, untouched for `hours`. */
  const temp = (top: string, hours = DAY + 1) => {
    mkdirSync(top, { recursive: true });
    markDisposable(top);
    return stale(top, hours);
  };
  return { ...f, shared, logs, old, config, run, stale, temp, store, pruned, thread, t3State };
}

/** A process working in `folder`, or naming `argument` on its command line, until the test ends. */
async function running(t: TestContext, folder: string, argument = '', env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)', '--', argument], {
    cwd: folder, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env },
  });
  t.after(() => child.kill('SIGKILL'));
  await new Promise((done, fail) => {
    child.stdout.once('data', done);
    child.once('exit', code => fail(new Error(`the helper process ended ${code}`)));
  });
  return String(child.pid);
}

const holding = (config: Config, ...pids: string[]): Config => ({ ...config, pids: () => pids });
const says = (lines: string[], path: string, reason: RegExp) => {
  const found = lines.filter(line => line.startsWith(`${path}: `));
  assert.equal(found.length, 1, `${path} is listed once, got ${JSON.stringify(found)}`);
  assert.match(found[0], reason);
};
const there = (...paths: string[]) => paths.map(path => existsSync(path));

/** A finished worktree with installed packages and a build. */
function built(f: ReturnType<typeof extras>, name = 'done', state = 'MERGED') {
  const tree = f.finished(name, state);
  write(join(tree, 'node_modules', 'a', 'i.js'));
  write(join(tree, '.next', 'x'));
  return { tree, builds: [join(tree, 'node_modules'), join(tree, '.next')] };
}

test('the builds of a merged or closed worktree go at once, and the worktree keeps its age', t => {
  const f = extras(t);
  const merged = built(f);
  const closed = built(f, 'dropped', 'CLOSED');
  const reviewed = f.review('reviewed', 'done');
  write(join(reviewed, 'node_modules', 'x'));
  const before = statSync(merged.tree).mtimeMs;
  const result = f.run();
  assert.deepEqual(there(...merged.builds, ...closed.builds, join(reviewed, 'node_modules')), [false, false, false, false, false]);
  assert.deepEqual(there(merged.tree, closed.tree, reviewed), [true, true, true]);
  assert.ok(Math.abs(statSync(merged.tree).mtimeMs - before) < 1);
  assert.equal(result.removed.filter(target => target.why.startsWith('rebuilt')).length, 5);
});

test('a worktree already at rest still goes whole, after its builds went', t => {
  const f = extras(t);
  const { tree, builds } = built(f);
  age(f.base, 100);
  // A process keeps the worktree itself, so only the builds are looked at again afterwards.
  f.run();
  assert.equal(existsSync(tree), false);
  const second = built(f, 'second');
  age(f.base, 100);
  const locked = { ...f.config, pulls: () => [] };
  apply(locked, plan(locked));
  assert.deepEqual(there(second.tree, ...second.builds), [true, true, true]);
  assert.equal(builds.length, 2);
});

const keptBuilds: [string, RegExp, (tree: string, f: ReturnType<typeof extras>) => Config | void][] = [
  ['an open pull request', /PR #9 is open/, (tree, f) => { f.pulls.push({ number: 9, headRefName: 'done', headRefOid: 'b'.repeat(40), state: 'OPEN', isCrossRepository: false }); }],
  ['a commit that is not pushed', /not the PR's head commit/, tree => { git(tree, 'commit', '-q', '--allow-empty', '-m', 'more'); }],
  ['no pull request', /no merged or closed PR/, (tree, f) => { f.pulls.length = 0; }],
  ['uncommitted work', /uncommitted changes/, tree => { write(join(tree, 'draft')); }],
  ['a lock', /locked/, (tree, f) => { git(f.main, 'worktree', 'lock', tree); }],
  ['this command running in it', /this command runs in it/, (tree, f) => ({ ...f.config, repo: tree })],
  ['a checkout inside its packages', /git checkout/, tree => { git(tree, 'init', '-q', join(tree, 'node_modules', 'inner')); }],
  ['packages that are a symlink', /symlink/, (tree, f) => {
    rmSync(join(tree, 'node_modules'), { recursive: true });
    write(join(f.main, '.git', 'info', 'exclude'), 'node_modules\n');
    symlinkSync(f.shared, join(tree, 'node_modules'));
  }],
  ['a tracked file among them', /git tracks files in it/, tree => { git(tree, 'add', '-f', '.next/x'); git(tree, 'commit', '-q', '-m', 'tracked'); }],
];

for (const [what, reason, spoil] of keptBuilds) {
  test(`builds are kept for ${what}, with the reason`, t => {
    const f = extras(t);
    const { tree, builds } = built(f);
    const config = spoil(tree, f) ?? f.config;
    // A commit of its own makes the pull request end there again, so the tracked file is the only fault.
    if (what === 'a tracked file among them') f.pulls[0].headRefOid = head(tree);
    const result = f.run(config);
    const guarded = what === 'a tracked file among them' ? builds[1] : builds[0];
    assert.equal(existsSync(guarded), true, guarded);
    assert.ok([...result.refused, ...result.needsHuman].some(line => line.startsWith(`${guarded}: `) && reason.test(line)), JSON.stringify(result.refused));
  });
}

test('builds of a review worktree are kept while a pull request holding its commit is open', t => {
  const f = extras(t);
  const { tree } = built(f);
  const review = f.review('reviewing', 'done');
  write(join(review, 'node_modules', 'x'));
  f.pulls.push({ number: 9, headRefName: 'again', headRefOid: head(tree), state: 'OPEN', isCrossRepository: false });
  const result = f.run();
  assert.equal(existsSync(join(review, 'node_modules')), true);
  says(result.refused, join(review, 'node_modules'), /PR #9 is open/);
});

test('a temp file with something mounted on it is left alone', t => {
  const f = extras(t);
  const file = f.temp(join(f.tmp, 'julia-mounted'), 100);
  const result = f.run({ ...f.config, mounts: () => ['/', file] });
  assert.equal(existsSync(file), true);
  says(result.needsHuman, file, /mounted/);
});

test('a log file with something mounted on it is left alone', t => {
  const f = extras(t);
  f.thread('a');
  const file = join(f.logs, 'events.a.log');
  write(file);
  age(file, 8 * DAY);
  const result = f.run({ ...f.config, mounts: () => ['/', file] });
  assert.equal(existsSync(file), true);
  says(result.needsHuman, file, /mounted/);
});

test('a temp folder a process only has as its TMPDIR stays', async t => {
  const f = extras(t);
  const path = f.temp(join(f.tmp, 'julia-run-held'), 100);
  const pid = await running(t, f.base, '', { TMPDIR: path });
  const result = f.run(holding(f.config, pid));
  assert.equal(existsSync(path), true);
  says(result.needsHuman, path, /environment names it/);
});

test('a session stays while a process works further down in its checkout, or has its id', async t => {
  const f = extras(t);
  const tree = join(f.worktreeHome, 'live');
  mkdirSync(join(tree, 'scripts'), { recursive: true });
  const below = sessionOf(f, tree, 's1');
  const named = sessionOf(f, join(f.worktreeHome, 'x'), 's2-in-environment');
  const pids = [await running(t, join(tree, 'scripts')), await running(t, f.base, '', { CLAUDE_CODE_SESSION_ID: 's2-in-environment' })];
  const result = f.run(holding(f.config, ...pids));
  assert.deepEqual(there(below, named), [true, true]);
  says(result.refused, below, /session may be running/);
  says(result.refused, named, /session may be running/);
});

test('a disposable folder holding a file of another user stays', t => {
  const f = extras(t);
  const paths = [f.temp(join(f.tmp, 'julia-shared'), 100), f.temp(join(f.scratch, 'shared'), 100)];
  const result = f.run({
    ...f.config,
    lstat: path => {
      const info = lstatSync(path);
      if (String(path).endsWith('shared/file')) info.uid += 1;
      return info as Stats;
    },
  });
  assert.deepEqual(there(...paths), [true, true]);
  for (const path of paths) says(result.needsHuman, path, /file of another user/);
});

test('an unmarked folder in scratch stays, a marked one beside it goes', t => {
  const f = extras(t);
  const theirs = join(f.stale(join(f.scratch, 'some-project'), 100, 'draft.csv'), 'draft.csv');
  const ours = f.temp(join(f.scratch, 'proof'), 100);
  const result = f.run();
  assert.deepEqual(there(theirs, ours), [true, false]);
  says(result.needsHuman, join(f.scratch, 'some-project'), /nothing shows Julia made it/);
});

test('a test folder carries the marker, so a killed run leaves one the cleaner may take', t => {
  const given = testFolder(t, 'marked-');
  assert.equal(existsSync(join(given, '..', DISPOSABLE)), true);
  assert.equal(existsSync(join(given, DISPOSABLE)), false);
});

test('a folder that cannot be read fails the after-merge clean, and observe shows it', t => {
  const f = extras(t);
  const path = f.temp(join(f.tmp, 'julia-closed'), 100);
  const inner = join(path, 'inner');
  mkdirSync(inner);
  age(path, 100);
  // The fixture opens it again before it removes it all.
  chmodSync(inner, 0);
  const state = join(f.base, 'state');
  const done = applyAndRecord(f.config, 'after-merge', { folder: state, head: 'abc', now: Date.now, free: () => 0 });
  assert.equal(done.exit, 2);
  assert.equal(existsSync(path), true);
  const shown = failuresSince(state, Date.now() - 3_600_000, Date.now(), RUN_LOST_AFTER);
  assert.match(shown[0].error, /julia-closed.*could not be read \(EACCES/);
});

const givenUp = (f: ReturnType<typeof extras>) => {
  const made = built(f, 'given-up', 'CLOSED');
  age(f.base, 100);
  return made;
};

test('a checkout and builds of a PR closed unmerged stay once GitHub has no such branch', t => {
  const f = extras(t);
  const { tree, builds } = givenUp(f);
  f.branches.delete('given-up');
  const result = f.run();
  assert.deepEqual(there(tree, ...builds), [true, true, true]);
  says(result.refused, builds[0], /closed unmerged and its branch is gone/);
  says(result.needsHuman, tree, /closed unmerged and its branch is gone/);
});

test('the same checkout goes while GitHub has its branch, and a merged one without it', t => {
  const f = extras(t);
  const closed = givenUp(f);
  const merged = built(f, 'landed');
  age(f.base, 100);
  assert.equal(f.branches.has('landed'), false);
  f.run();
  assert.deepEqual(there(closed.tree, merged.tree), [false, false]);
});

test('builds are kept while a process is in the worktree', async t => {
  const f = extras(t);
  const { tree, builds } = built(f);
  const result = f.run(holding(f.config, await running(t, tree)));
  assert.deepEqual(there(...builds), [true, true]);
  says(result.refused, builds[0], /a process is using it/);
});

test('builds are looked at again before they go', async t => {
  const f = extras(t);
  const { tree, builds } = built(f);
  const planned = plan(f.config);
  f.pulls.push({ number: 9, headRefName: 'done', headRefOid: 'b'.repeat(40), state: 'OPEN', isCrossRepository: false });
  const opened = apply(f.config, planned);
  says(opened.needsHuman, builds[0], /not removed, PR #9 is open/);
  f.pulls.pop();
  const listed = plan(f.config);
  f.pids.push(await running(t, tree));
  const busy = apply(f.config, listed);
  says(busy.needsHuman, builds[0], /a process is using it/);
  assert.deepEqual(there(...builds), [true, true]);
});

test('a commit made after the listing keeps the builds', t => {
  const f = extras(t);
  const { tree, builds } = built(f);
  const planned = plan(f.config);
  assert.ok(planned.targets.some(target => target.path === builds[0]));
  git(tree, 'commit', '-q', '--allow-empty', '-m', 'local, not pushed');
  write(join(tree, 'node_modules', 'draft'), 'a draft');
  const result = apply(f.config, planned);
  assert.deepEqual(there(...builds, join(tree, 'node_modules', 'draft')), [true, true, true]);
  says(result.needsHuman, builds[0], /commit or branch changed/);
});

test('nothing of a worktree outside the worktree folder, and no builds without the pull requests', t => {
  const f = extras(t);
  const inside = built(f);
  const outside = join(f.base, 'elsewhere');
  git(f.main, 'worktree', 'add', '-q', '--detach', outside, 'done');
  write(join(outside, 'node_modules', 'x'));
  f.run({ ...f.config, pulls: () => { throw new Error('GitHub is down'); } });
  assert.deepEqual(there(...inside.builds, join(outside, 'node_modules')), [true, true, true]);
  f.run();
  assert.deepEqual(there(...inside.builds, join(outside, 'node_modules')), [false, false, true]);
});

test("Julia's temp files and folders a day old go, from both temp folders", t => {
  const f = extras(t);
  const names = ['julia-review-1', 'julia-firebase-session-a', 'julia-run-a'];
  const paths = [f.tmp, f.shared].flatMap(root => names.map(name => f.temp(join(root, name))));
  const young = f.temp(join(f.tmp, 'julia-young'), DAY - 1);
  const other = f.temp(join(f.tmp, 'card-scene'), 100);
  const result = f.run();
  assert.deepEqual(there(...paths), paths.map(() => false));
  assert.deepEqual(there(young, other), [true, true]);
  assert.equal(result.removed.length, paths.length);
  assert.equal(isTempName('notes.txt'), false);
});

test("another project's test folders and browser profiles stay, and Julia's of the same name go", t => {
  const f = extras(t);
  // What browsers and tools name their folders, whichever project runs them.
  const names = ['firebase-session-a', 'playwright-artifacts-a', 'playwright_chromiumdev_profile-a', 'playwright-transform-cache-1000', 'org.chromium.Chromium.a', '.com.google.Chrome.a'];
  const run = useJuliaTmp({ TMPDIR: f.tmp });
  const ours = names.map(name => f.stale(join(run, name), DAY + 1));
  age(run, DAY + 1);
  age(run, DAY + 1);
  const theirs = [f.tmp, f.shared].flatMap(root => names.map(name => f.stale(join(root, name), 100)));
  f.run();
  assert.deepEqual(there(...ours, run), ours.concat(run).map(() => false));
  assert.deepEqual(there(...theirs), theirs.map(() => true));
});

test("a run's temp folder is Julia's by name, and made once", t => {
  const f = extras(t);
  const environment = { TMPDIR: f.tmp };
  const made = useJuliaTmp(environment);
  assert.ok(isTempName(basename(made)) && existsSync(made));
  assert.equal(environment.TMPDIR, made);
  assert.equal(useJuliaTmp(environment), made);
});

test('temp is kept when a process works in it or names it, holds a checkout, or is a symlink', async t => {
  const f = extras(t);
  const [inside, mentioned, checkout] = ['julia-in', 'julia-named', 'julia-checkout'].map(name => join(f.tmp, name));
  for (const path of [inside, mentioned, checkout]) f.temp(path);
  git(f.base, 'init', '-q', join(checkout, 'repo'));
  const target = f.temp(join(f.base, 'precious'), 100);
  const link = join(f.tmp, 'julia-link');
  symlinkSync(target, link);
  const pids = [await running(t, inside), await running(t, f.base, mentioned)];
  age(f.tmp, 100);
  const result = f.run(holding(f.config, ...pids));
  assert.deepEqual(there(inside, mentioned, checkout, link, join(target, 'file')), [true, true, true, true, true]);
  says(result.needsHuman, inside, /a process is using it/);
  says(result.needsHuman, mentioned, /command line names it/);
  says(result.needsHuman, checkout, /git checkout/);
});

test("temp of another user, or with something mounted on it, is left alone", t => {
  const f = extras(t);
  const [theirs, mounted] = ['julia-theirs', 'julia-mounted'].map(name => f.temp(join(f.tmp, name), 100));
  const result = f.run({
    ...f.config,
    mounts: () => ['/', mounted],
    lstat: path => {
      const info = lstatSync(path);
      if (String(path) === theirs) info.uid += 1;
      return info as Stats;
    },
  });
  assert.deepEqual(there(theirs, mounted), [true, true]);
  says(result.needsHuman, mounted, /mounted/);
});

test('temp that changed after it was listed stays', t => {
  const f = extras(t);
  const path = f.temp(join(f.tmp, 'julia-back'), 100);
  const planned = plan(f.config);
  write(join(path, 'new'));
  says(apply(f.config, planned).needsHuman, path, /changed since it was listed/);
});

test('a backup saved under a julia- name stays, beside a test run of the same age that goes', t => {
  const f = extras(t);
  const folder = join(f.tmp, 'julia-recipe-export');
  mkdirSync(folder, { mode: 0o700 });
  write(join(folder, 'household.json'), '{"recipes":[{"title":"Dinner"}]}');
  age(folder, 48);
  const file = join(f.tmp, 'julia-2026-12-01.json');
  write(file, '{}');
  age(file, 48);
  const run = useJuliaTmp({ TMPDIR: f.tmp });
  age(run, 48);
  const result = f.run();
  assert.deepEqual(there(join(folder, 'household.json'), file, run), [true, true, false]);
  says(result.needsHuman, folder, /nothing shows Julia made it/);
  says(result.needsHuman, file, /nothing shows Julia made it/);
});

test('temp that lost its marker after it was listed stays', t => {
  const f = extras(t);
  const path = f.temp(join(f.tmp, 'julia-claimed'), 100);
  const planned = plan(f.config);
  rmSync(join(path, DISPOSABLE));
  age(path, 100);
  apply(f.config, planned);
  assert.equal(existsSync(path), true);
});

test('a scratch folder shared with other projects keeps what is in it', t => {
  const f = extras(t);
  const shared = join(f.base, 'projects');
  const draft = join(f.stale(join(shared, 'other-project'), 96, 'draft.md'), 'draft.md');
  const sealedOne = join(shared, 'sealed-theirs');
  mkdirSync(sealedOne);
  age(sealedOne, 100);
  chmodSync(sealedOne, 0o300);
  t.after(() => { if (existsSync(sealedOne)) chmodSync(sealedOne, 0o700); });
  const session = f.stale(join(f.sessions, encodePath(join(shared, 'other-project')), 's1'), 100);
  const result = f.run({ ...f.config, scratch: shared, sessionPrefixes: sessionPrefixes(join(f.base, 'home'), shared) });
  assert.deepEqual(there(draft, sealedOne, session), [true, true, true]);
  says(result.needsHuman, shared, /only a folder named julia-scratch/);
});

/** A session folder for a checkout at `folder`. */
const sessionOf = (f: ReturnType<typeof extras>, folder: string, id: string, hours = DAY + 1) => f.stale(join(f.sessions, encodePath(folder), id), hours);

test("day-old session folders of Julia's checkouts go, and no other project's", t => {
  const f = extras(t);
  const gone = [sessionOf(f, join(f.worktreeHome, 'x'), 's1'), sessionOf(f, f.main, 's2')];
  const elsewhere = f.review('run-from-here');
  const theirs = f.stale(join(f.sessions, '-home-u--t3-worktrees-Moneypenny-a', 's3'), 100);
  const young = sessionOf(f, join(f.worktreeHome, 'x'), 's4', DAY - 1);
  // A folder beside the main checkout, and another project's card in a folder of Julia's scratch.
  const beside = sessionOf(f, `${f.main}-other`, 's5');
  const card = sessionOf(f, join(f.base, 'julia-scratch-mon-73'), 's6');
  const config = { ...f.config, repo: elsewhere, sessionPrefixes: [...f.config.sessionPrefixes, encodePath(join(f.base, 'julia-scratch'))] };
  f.run(config);
  assert.deepEqual(there(...gone, theirs, young, beside, card), [false, false, true, true, true, true]);
});

test('the current session, and one whose checkout or name a live process has, stays', async t => {
  const f = extras(t);
  const tree = join(f.worktreeHome, 'live');
  mkdirSync(tree, { recursive: true });
  const current = sessionOf(f, join(f.worktreeHome, 'x'), 'this-session');
  const here = sessionOf(f, f.main, 's1');
  const working = sessionOf(f, tree, 's2');
  const named = sessionOf(f, join(f.worktreeHome, 'x'), 's3-resumed');
  const held = sessionOf(f, join(f.worktreeHome, 'x'), 's4');
  const pids = [await running(t, tree), await running(t, f.base, '--resume=s3-resumed'), await running(t, held)];
  const result = f.run(holding(f.config, ...pids));
  assert.deepEqual(there(current, here, working, named, held), [true, true, true, true, true]);
  says(result.refused, current, /current session/);
  says(result.refused, here, /current session/);
  says(result.refused, working, /session may be running/);
  says(result.refused, named, /session may be running/);
  says([...result.refused, ...result.needsHuman], held, /may be running|using it/);
  assert.deepEqual(result.needsHuman.filter(line => /session/.test(line) && /current|may be running/.test(line)), [], 'nothing here for a person');
});

test('scratch folders 3 days old go, from the new and the old scratch folder', t => {
  const f = extras(t);
  const gone = [f.temp(join(f.scratch, 'proof'), 73), f.temp(join(f.old, 'proof'), 73)];
  const kept = [f.temp(join(f.scratch, 'young'), 71), f.temp(join(f.scratch, 'emulator-runs'), 100)];
  write(join(f.scratch, 'note.patch'));
  age(join(f.scratch, 'note.patch'), 100);
  f.run();
  assert.deepEqual(there(...gone), [false, false]);
  assert.deepEqual(there(...kept, join(f.scratch, 'note.patch')), [true, true, true]);
});

test('old verify-julia runs go from the old scratch folder too', t => {
  const f = extras(t);
  const run = join(f.old, 'verify-julia', '0123456789abcdef', '2026-12-01T00-00-00-000Z-abc123');
  f.stale(run, 100);
  f.run();
  assert.equal(existsSync(run), false);
});

test("scratch is kept for another project, a checkout or a process", async t => {
  const f = extras(t);
  const [theirs, card, checkout, busy] = ['moneypenny-proof', 'mon73-real', 'clone', 'busy'].map(name => join(f.scratch, name));
  for (const path of [theirs, card, checkout, busy]) f.temp(path);
  git(f.base, 'init', '-q', join(checkout, 'repo'));
  const pid = await running(t, busy);
  age(f.scratch, 100);
  const result = f.run(holding(f.config, pid));
  assert.deepEqual(there(theirs, card, checkout, busy), [true, true, true, true]);
  says(result.needsHuman, theirs, /another project's/);
  says(result.needsHuman, card, /another project's/);
  says(result.needsHuman, checkout, /git checkout/);
  says(result.needsHuman, busy, /a process is using it/);
});

/** What a killed `backup.test.ts` leaves. */
function sealed(f: ReturnType<typeof extras>, t: TestContext, hours: number, name = 'backup-unit-abc') {
  const path = join(f.scratch, name);
  mkdirSync(path, { recursive: true });
  markDisposable(path);
  age(path, hours);
  chmodSync(path, 0o300);
  t.after(() => { if (existsSync(path)) chmodSync(path, 0o700); });
  return path;
}

test('a folder a killed backup test left unreadable is listed without writing, then opened and removed', t => {
  const f = extras(t);
  const path = sealed(f, t, 100);
  const planned = plan(f.config);
  assert.equal(statSync(path).mode & 0o777, 0o300);
  assert.deepEqual(planned.targets.map(target => target.path), [path]);
  apply(f.config, planned);
  assert.equal(existsSync(path), false);
});

test('a shut folder further down a test folder is opened and removed too', t => {
  const f = extras(t);
  const top = join(f.scratch, 'sealed-nested');
  const inner = join(top, 'scratch', 'backup-unit-a');
  mkdirSync(inner, { recursive: true });
  markDisposable(top);
  age(top, 100);
  chmodSync(inner, 0o300);
  const result = f.run();
  assert.deepEqual(result.needsHuman, []);
  assert.equal(existsSync(top), false);
});

test('a sealed folder stays when young, when held, or when it is not that test\'s', async t => {
  const f = extras(t);
  const young = sealed(f, t, 71, 'backup-unit-young');
  const held = sealed(f, t, 100, 'backup-unit-held');
  const unknown = sealed(f, t, 100, 'shut-by-someone');
  const config = holding(f.config, await running(t, f.base, held));
  assert.deepEqual(plan(config).targets, [], 'none of them is even listed for removal');
  const result = f.run(config);
  assert.deepEqual(there(young, held, unknown), [true, true, true]);
  assert.equal(statSync(unknown).mode & 0o777, 0o300);
  says(result.needsHuman, held, /command line names it/);
  says(result.unreadable, unknown, /could not be read/);
});

test("julia-next's provider logs over 7 days old go, unless a process has one open", async t => {
  const f = extras(t);
  for (const id of ['a', 'b', 'c']) f.thread(id);
  const [old, rotated, young, open, other] = ['events.a.log', 'events.a.log.1', 'events.b.log', 'events.c.log', 'server.trace.ndjson'].map(name => join(f.logs, name));
  for (const [path, days] of [[old, 8], [rotated, 8], [young, 6], [open, 8], [other, 30]] as const) {
    write(path);
    age(path, days * DAY);
  }
  const result = f.run(holding(f.config, await running(t, f.base, open)));
  assert.deepEqual(there(old, rotated, young, open, other), [false, false, true, true, true]);
  says(result.needsHuman, open, /command line names it/);
});

test("another project's provider logs stay, and so do logs no thread can be told for", t => {
  const f = extras(t);
  const hash = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);
  // T3 cuts a long id short in the file's name and ends it in a hash of the whole id.
  const [ours, theirs] = ['ours', 'theirs'].map(who => `thread:delegated-task:command%3Amcp%3A${who}-0000-1111:delegated-task-that-goes-on`);
  f.thread('thread:mcp:Aa-1');
  f.thread(ours, 'julia', 'orchestration_v2_projection_threads');
  f.thread('thread:mcp:Bb-2', 'other');
  f.thread(theirs, 'other', 'orchestration_v2_projection_threads');
  const log = (name: string) => { const path = join(f.logs, name); write(path); age(path, 8 * DAY); return path; };
  const julia = [log('events.thread-mcp-aa-1.log'), log(`events.thread-delegated-task-command-3amcp-3aours-${hash(ours)}.log.2`)];
  const kept = [
    log('events.thread-mcp-bb-2.log'), log(`events.thread-delegated-task-command-3amcp-3atheirs-${hash(theirs)}.log`),
    log('events.thread-mcp-unknown.log'), log('events._global.log'), log('events.mcp-launch-0123456789abcdef.log'),
  ];
  f.run();
  assert.deepEqual(there(...julia), [false, false]);
  assert.deepEqual(there(...kept), kept.map(() => true));
});

test('no provider log goes when T3 cannot say whose they are, and that is a failure', t => {
  const f = extras(t);
  const path = join(f.logs, 'events.a.log');
  write(path);
  age(path, 8 * DAY);
  write(f.t3State + '.broken', 'not a database');
  const result = f.run({ ...f.config, extras: { ...f.config.extras!, t3State: f.t3State + '.broken' } });
  assert.equal(existsSync(path), true);
  assert.ok(result.unreadable.some(line => /no provider log is removed/.test(line)), JSON.stringify(result.unreadable));
});

test('a prune that fails ends the after-merge clean badly, and the alert tells the phone on its next tick', async t => {
  const f = extras(t);
  const state = join(f.base, 'state');
  f.store.lastPruned = () => undefined;
  f.store.prune = () => { throw new Error('no space left'); };
  const done = applyAndRecord(f.config, 'after-merge', { folder: state, head: 'abc', now: Date.now, free: () => 0 });
  assert.equal(done.exit, 2);
  assert.match(readFileSync(join(state, 'events.log'), 'utf8'), /clean-error pnpm store: could not remove, no space left/);
  const sent: string[] = [];
  await tick({ folder: state, now: Date.now, disk: () => ({ used: 1, free: 99 }), send: async (title, text) => { sent.push(`${title} | ${text}`); return 'id'; } });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /cleaner failed \| .*no space left/);
});

/** A review worktree in temp whose folder is gone, as git still records it. */
function vanished(f: ReturnType<typeof extras>, commit = 'main') {
  const path = join(f.tmp, 'julia-pr-review');
  git(f.main, 'worktree', 'add', '-q', '--detach', path, commit);
  rmSync(path, { recursive: true });
  return path;
}
const recorded = (f: ReturnType<typeof extras>, path: string) => git(f.main, 'worktree', 'list', '--porcelain').includes(path);

test("git's record of a vanished worktree goes when GitHub has its commit", t => {
  const f = extras(t);
  const path = vanished(f);
  const result = f.run();
  assert.equal(recorded(f, path), false);
  assert.equal(result.removed.length, 1);
});

test("git's record of a vanished worktree is kept for staged work, which can still be read", t => {
  const f = extras(t);
  const path = join(f.tmp, 'julia-pr-review');
  git(f.main, 'worktree', 'add', '-q', '--detach', path, 'main');
  write(join(path, 'staged'), 'only here');
  git(path, 'add', 'staged');
  const record = adminDir(path);
  rmSync(path, { recursive: true });
  const result = f.run();
  assert.equal(recorded(f, path), true);
  says(result.needsHuman, path, /staged changes/);
  assert.equal(git(f.main, '--git-dir', record, 'show', ':staged'), 'only here');
});

test("git's record of a vanished worktree is looked at again, and stays if its HEAD moved", t => {
  const f = extras(t);
  const path = join(f.tmp, 'julia-pr-review');
  git(f.main, 'worktree', 'add', '-q', '--detach', path, 'main');
  const record = adminDir(path);
  const first = head(path);
  rmSync(path, { recursive: true });
  const planned = plan(f.config);
  assert.ok(planned.targets.some(target => target.path === path));
  const local = git(f.main, 'commit-tree', `${first}^{tree}`, '-p', first, '-m', 'local only').trim();
  git(f.main, '--git-dir', record, 'update-ref', '--no-deref', 'HEAD', local);
  says(apply(f.config, planned).needsHuman, path, /commit or branch changed/);
  assert.equal(git(f.main, '--git-dir', record, 'rev-parse', 'HEAD').trim(), local);
});

const down = () => { throw new Error('HTTP 503'); };

test('GitHub not answering is a failed clean, at the listing and at the removal', async t => {
  const f = extras(t);
  const path = vanished(f);
  const state = join(f.base, 'state');
  const sent: string[] = [];
  const send = async (title: string, text: string) => { sent.push(`${title} | ${text}`); return 'id'; };
  const done = applyAndRecord({ ...f.config, ask: down }, 'after-merge', { folder: state, head: 'abc', now: Date.now, free: () => 0 });
  assert.equal(done.exit, 2);
  assert.equal(recorded(f, path), true);
  await tick({ folder: state, now: Date.now, disk: () => ({ used: 1, free: 99 }), send });
  assert.match(sent[0], /cleaner failed \| .*GitHub could not be asked \(HTTP 503\)/);
  // It answers while the list is made and not when the record is about to go.
  let gone = false;
  const planned = plan({ ...f.config, ask: path => (gone ? down() : f.config.ask(path)) });
  assert.ok(planned.targets.some(target => target.path === path));
  gone = true;
  assert.equal(apply({ ...f.config, ask: down }, planned).failed.length, 1);
});

test('GitHub not answering about a worktree with its folder is a failed clean too', t => {
  const f = extras(t);
  f.review('asked');
  age(f.base, 100);
  const result = f.run({ ...f.config, ask: down });
  assert.ok(result.unreadable.some(line => /GitHub could not be asked/.test(line)), JSON.stringify(result));
});

const keptEntries: [string, RegExp, (f: ReturnType<typeof extras>, path: string) => void, string?][] = [
  ['a commit GitHub does not show', /HEAD names a commit GitHub does not show/, f => { f.onMain.clear(); f.tips.clear(); }],
  ['an open pull request', /PR #9 is open/, f => { f.pulls.push({ number: 9, headRefName: 'x', headRefOid: head(f.main), state: 'OPEN', isCrossRepository: false }); }],
  ['a lock', /worktree \(detached\)/, (f, path) => { git(f.main, 'worktree', 'lock', path); }],
];

for (const [what, reason, spoil] of keptEntries) {
  test(`git's record of a vanished worktree is kept for ${what}`, t => {
    const f = extras(t);
    const path = vanished(f);
    spoil(f, path);
    const result = f.run();
    assert.equal(recorded(f, path), true);
    assert.ok(result.needsHuman.some(line => line.startsWith(`${path}: `) && reason.test(line)), JSON.stringify(result.needsHuman));
  });
}

test("git's record stays when the pull requests cannot be read", t => {
  const f = extras(t);
  const path = vanished(f);
  const result = f.run({ ...f.config, pulls: () => { throw new Error('down'); } });
  assert.equal(recorded(f, path), true);
  says(result.needsHuman, path, /pull requests could not be read/);
});

test('the store is pruned once a week, in each folder that has one', t => {
  const f = extras(t);
  const last = (days: number | undefined) => { f.store.lastPruned = () => (days === undefined ? undefined : Date.now() - days * DAY * 3_600_000); };
  last(6);
  f.run();
  assert.deepEqual(f.pruned, []);
  for (const days of [8, undefined]) {
    last(days);
    f.pruned.length = 0;
    f.run();
    assert.deepEqual(f.pruned, [f.main, 'recorded']);
  }
});

test('the store is not pruned while pnpm is installing, and a failed prune is said', async t => {
  const f = extras(t);
  f.store.lastPruned = () => undefined;
  const pid = await running(t, f.base, '/usr/bin/pnpm');
  const table = join(f.base, 'proc', pid);
  write(join(table, 'cmdline'), ['node', '/usr/local/bin/pnpm', 'install', ''].join('\0'));
  const busy = f.run({ ...f.config, pids: () => [pid], proc: join(f.base, 'proc'), owner: () => process.getuid!() + 1 });
  assert.deepEqual(f.pruned, []);
  says(busy.needsHuman, 'pnpm store', /pnpm is installing/);
  f.store.prune = () => { throw new Error('no space'); };
  const full = f.run();
  says(full.needsHuman, 'pnpm store', /could not remove, no space/);
  assert.deepEqual(full.failed, ['pnpm store: could not remove, no space']);
  assert.deepEqual(busy.failed, [], 'waiting for pnpm is not a failure');
  assert.equal(isInstalling(['node', '/x/pnpm.cjs', 'i', ''].join('\0')), true);
  assert.equal(isInstalling(['pnpm', 'clean-server', ''].join('\0')), false);
});
