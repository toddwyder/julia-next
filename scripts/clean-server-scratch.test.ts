// Every rule of `clean-server-scratch.ts` that removes something, and every reason it gives for not
// removing it, on real folders and git repositories. What GitHub answers is passed in as plain data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, rmSync, statSync, symlinkSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { age, fixture, git, head, write } from './clean-server-fixture.ts';
import { encodePath } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { isInstalling, isTempName, type Extras } from './clean-server-scratch.ts';

const DAY = 24;

/** The fixture with every extra rule on, over folders of its own. */
function extras(t: TestContext) {
  const f = fixture(t);
  const shared = join(f.base, 'shared-tmp');
  const logs = join(f.base, 'logs');
  const old = join(f.base, 'old-scratch');
  for (const folder of [shared, logs, old, f.tmp]) mkdirSync(folder, { recursive: true });
  const pruned: string[] = [];
  const store = {
    folders: [f.main, join(f.base, 'no-such-folder')],
    lastPruned: (): number | undefined => Date.now(),
    pruned: () => { pruned.push('recorded'); },
    prune: (folder: string) => { pruned.push(folder); },
  };
  const more: Extras = { sharedTmp: [shared], logs, session: 'this-session', store };
  const config: Config = { ...f.config, oldScratch: old, extras: more };
  /** Lists and removes, with everything already as old as the test made it. */
  const run = (next: Config = config) => apply(next, plan(next));
  /** A file at `path`, the whole of `top` then untouched for `hours`. */
  const stale = (top: string, hours: number, file = 'file') => {
    write(join(top, file));
    age(top, hours);
    return top;
  };
  return { ...f, shared, logs, old, config, run, stale, store, pruned };
}

/** A process working in `folder`, or naming `argument` on its command line, until the test ends. */
async function running(t: TestContext, folder: string, argument = '') {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)', '--', argument], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'] });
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
  const file = join(f.tmp, 'julia-mounted.log');
  write(file);
  age(file, 100);
  const result = f.run({ ...f.config, mounts: () => ['/', file] });
  assert.equal(existsSync(file), true);
  says(result.needsHuman, file, /mounted/);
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

test('temp files, test folders and browser profiles a day old go, from both temp folders', t => {
  const f = extras(t);
  const names = ['julia-review-1', 'firebase-session-a', 'playwright-artifacts-a', 'playwright_chromiumdev_profile-a', 'playwright-transform-cache-1000', 'org.chromium.Chromium.a', '.com.google.Chrome.a'];
  const paths = [f.tmp, f.shared].flatMap(root => names.map(name => f.stale(join(root, name), DAY + 1)));
  const log = join(f.tmp, 'julia-815.log');
  write(log);
  age(log, DAY + 1);
  const young = f.stale(join(f.tmp, 'julia-young'), DAY - 1);
  const other = f.stale(join(f.tmp, 'card-scene'), 100);
  const result = f.run();
  assert.deepEqual(there(...paths, log), paths.concat(log).map(() => false));
  assert.deepEqual(there(young, other), [true, true]);
  assert.equal(result.removed.length, paths.length + 1);
  assert.equal(isTempName('notes.txt'), false);
});

test('temp is kept when a process works in it or names it, holds a checkout, or is a symlink', async t => {
  const f = extras(t);
  const [inside, mentioned, checkout] = ['julia-in', 'julia-named', 'julia-checkout'].map(name => join(f.tmp, name));
  for (const path of [inside, mentioned, checkout]) write(join(path, 'file'));
  git(f.base, 'init', '-q', join(checkout, 'repo'));
  const target = f.stale(join(f.base, 'precious'), 100);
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
  const [theirs, mounted] = ['julia-theirs', 'julia-mounted'].map(name => f.stale(join(f.tmp, name), 100));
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
  const path = f.stale(join(f.tmp, 'julia-back'), 100);
  const planned = plan(f.config);
  write(join(path, 'new'));
  says(apply(f.config, planned).needsHuman, path, /changed since it was listed/);
});

/** A session folder for a checkout at `folder`. */
const sessionOf = (f: ReturnType<typeof extras>, folder: string, id: string, hours = DAY + 1) => f.stale(join(f.sessions, encodePath(folder), id), hours);

test("day-old session folders of Julia's checkouts go, and no other project's", t => {
  const f = extras(t);
  const gone = [sessionOf(f, join(f.worktreeHome, 'x'), 's1'), sessionOf(f, f.main, 's2')];
  const elsewhere = f.review('run-from-here');
  const theirs = f.stale(join(f.sessions, '-home-u--t3-worktrees-Moneypenny-a', 's3'), 100);
  const young = sessionOf(f, join(f.worktreeHome, 'x'), 's4', DAY - 1);
  f.run({ ...f.config, repo: elsewhere });
  assert.deepEqual(there(...gone, theirs, young), [false, false, true, true]);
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
  const gone = [f.stale(join(f.scratch, 'proof'), 73), f.stale(join(f.old, 'proof'), 73)];
  const kept = [f.stale(join(f.scratch, 'young'), 71), f.stale(join(f.scratch, 'emulator-runs'), 100)];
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
  for (const path of [theirs, card, checkout, busy]) write(join(path, 'file'));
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
  says(result.needsHuman, unknown, /could not be checked/);
});

test('provider logs over 7 days old go, unless a process has one open', async t => {
  const f = extras(t);
  const [old, rotated, young, open, other] = ['events.a.log', 'events._global.log.1', 'events.b.log', 'events.c.log', 'server.trace.ndjson'].map(name => join(f.logs, name));
  for (const [path, days] of [[old, 8], [rotated, 8], [young, 6], [open, 8], [other, 30]] as const) {
    write(path);
    age(path, days * DAY);
  }
  const result = f.run(holding(f.config, await running(t, f.base, open)));
  assert.deepEqual(there(old, rotated, young, open, other), [false, false, true, true, true]);
  says(result.needsHuman, open, /command line names it/);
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
  says(f.run().needsHuman, 'pnpm store', /could not remove, no space/);
  assert.equal(isInstalling(['node', '/x/pnpm.cjs', 'i', ''].join('\0')), true);
  assert.equal(isInstalling(['pnpm', 'clean-server', ''].join('\0')), false);
});
