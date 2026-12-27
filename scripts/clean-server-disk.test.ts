// What `pnpm clean-server` does to a real disk. Each case builds its own git repository, origin,
// worktrees and temp folders, then runs the cleaner on them. The pull request list is plain data.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, symlinkSync, writeFileSync, lstatSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { encodePath, sessionPrefixes, type Pull } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { scratchDir } from './scratch-dir.mjs';

const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), ...identity } as unknown as NodeJS.ProcessEnv;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function write(path: string, text = 'x') {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Makes everything under `path` look untouched for `hours`. Links are not followed. */
function age(path: string, hours = 100) {
  const at = new Date(Date.now() - hours * 3_600_000);
  if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) age(join(path, name), hours);
  lutimesSync(path, at, at);
}

function fixture(t: TestContext) {
  mkdirSync(scratchDir, { recursive: true });
  const base = realpathSync(mkdtempSync(join(scratchDir, 'cs-test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, 'origin.git');
  const main = join(base, 'main');
  git(base, 'init', '-q', '--bare', '-b', 'main', origin);
  git(base, 'clone', '-q', origin, main);
  write(join(main, '.gitignore'), 'node_modules/\n.next/\ndist/\ncache/\n.env.local\nnotes.local\nnext-env.d.ts*\n*.tsbuildinfo\n*-debug.log\n.emulators*\n');
  write(join(main, 'app.txt'), 'app\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-qm', 'first');
  git(main, 'push', '-q', 'origin', 'HEAD:main');
  const trees = join(base, 'home', '.t3', 'worktrees', 'julia-next');
  const tmp = join(base, 'tmp');
  const sessions = join(tmp, 'claude');
  const scratch = join(base, 'scratch');
  const logs = join(base, 'logs');
  for (const folder of [trees, sessions, join(scratch, 'verify-julia'), logs]) mkdirSync(folder, { recursive: true });
  let pulls: Pull[] = [];
  const config: Config = {
    repo: main, origin, worktreeRoots: [trees, scratch, tmp], tmp, sessions,
    sessionPrefixes: sessionPrefixes(join(base, 'home'), scratch), scratch, pulls: () => pulls,
  };
  const tree = (name: string, ...args: string[]) => {
    const path = join(trees, name);
    git(main, 'worktree', 'add', '-q', ...(args.length ? args : ['--detach']), path);
    return path;
  };
  const idle = () => age(base);
  const run = () => {
    idle();
    return apply(config, plan(config));
  };
  return { base, origin, main, trees, tmp, sessions, scratch, logs, config, tree, idle, run, setPulls: (next: Pull[]) => { pulls = next; } };
}

const about = (lines: string[], text: string) => lines.filter(line => line.includes(text));

test('a finished worktree with only rebuildable folders is removed', t => {
  const f = fixture(t);
  const done = f.tree('done');
  write(join(done, 'node_modules', 'a', 'index.js'));
  write(join(done, '.next', 'x'));
  const result = f.run();
  assert.deepEqual(result.needsHuman, []);
  assert.equal(existsSync(done), false);
});

test('a worktree path with a newline is read whole, beside one that is its prefix', t => {
  const f = fixture(t);
  const prefix = f.tree('a');
  const odd = f.tree('a\nb');
  write(join(prefix, 'uncommitted'));
  const result = f.run();
  assert.equal(existsSync(odd), false, 'the clean one with a newline is removed');
  assert.equal(existsSync(prefix), true, 'the dirty one it starts like is kept');
  assert.deepEqual(result.unreadable, []);
});

test('a worktree holding another worktree is never removed', t => {
  const f = fixture(t);
  for (const folder of ['cache', 'dist']) {
    const outer = f.tree(`outer-${folder}`);
    const inner = join(outer, folder, 'inner');
    git(f.main, 'worktree', 'add', '-q', '--detach', inner);
    write(join(inner, 'only-here'));
    const result = f.run();
    assert.equal(existsSync(join(inner, 'only-here')), true, folder);
    assert.equal(about(result.needsHuman, `outer-${folder} `).length, 1, folder);
  }
});

test('ignored files and edits Git is told to hide keep a worktree', t => {
  const f = fixture(t);
  const env_ = f.tree('cache-env');
  write(join(env_, 'cache', '.env.local'), 'KEY=1');
  const notes = f.tree('notes');
  write(join(notes, 'notes.local'), 'mine');
  const assumed = f.tree('assumed');
  git(assumed, 'update-index', '--assume-unchanged', 'app.txt');
  appendFileSync(join(assumed, 'app.txt'), 'edit');
  const skipped = f.tree('skipped');
  git(skipped, 'update-index', '--skip-worktree', 'app.txt');
  appendFileSync(join(skipped, 'app.txt'), 'edit');
  const result = f.run();
  for (const path of [env_, notes, assumed, skipped]) {
    assert.equal(existsSync(path), true, path);
    assert.equal(about(result.needsHuman, `${path} `).length, 1, path);
  }
});

for (const name of ['next-env.d.ts', 'tsconfig.tsbuildinfo', 'firebase-debug.log', 'firestore-debug.log', 'ui-debug.log', '.emulators-6815160d.json']) {
  test(`the generated file ${name} does not keep a worktree`, t => {
    const f = fixture(t);
    const done = f.tree('done');
    write(join(done, name));
    assert.deepEqual(f.run().needsHuman, []);
    assert.equal(existsSync(done), false);
  });
}

test('a name only like a generated file, or one below the root, still keeps a worktree', t => {
  const f = fixture(t);
  const names = [
    'next-env.d.ts.bak', 'other.tsbuildinfo', 'notes-debug.log', '.emulators.json', '.emulators-1.json.bak',
    'sub/next-env.d.ts', 'sub/tsconfig.tsbuildinfo', 'sub/firebase-debug.log', 'sub/.emulators-1.json',
  ];
  const trees = names.map((name, index) => {
    const path = f.tree(`like-${index}`);
    write(join(path, 'sub', 'tracked'));
    git(path, 'add', '-A');
    git(path, 'commit', '-qm', 'folder');
    git(path, 'push', '-q', 'origin', `HEAD:refs/heads/like-${index}`);
    write(join(path, name));
    return path;
  });
  const result = f.run();
  for (const [index, path] of trees.entries()) {
    assert.equal(existsSync(path), true, names[index]);
    assert.equal(about(result.needsHuman, `${path} `).filter(line => line.includes('ignored files')).length, 1, names[index]);
  }
});

test('a symlinked cleanup folder is refused, and nothing behind it is touched', t => {
  const f = fixture(t);
  const elsewhere = join(f.base, 'elsewhere');
  write(join(elsewhere, 'julia-x', 'keep'));
  write(join(elsewhere, `${encodePath(f.trees)}-gone`, 'keep'));
  write(join(elsewhere, 'abc', 'run', 'keep'));
  mkdirSync(join(elsewhere, 'empty'));
  const linked: Config = { ...f.config, tmp: join(f.base, 'tmp-link'), sessions: join(f.base, 'sessions-link'), scratch: join(f.base, 'scratch-link') };
  mkdirSync(linked.scratch);
  symlinkSync(elsewhere, linked.tmp);
  symlinkSync(elsewhere, linked.sessions);
  symlinkSync(elsewhere, join(linked.scratch, 'verify-julia'));
  // A run folder reached through a symlinked checkout folder.
  symlinkSync(join(elsewhere, 'abc'), join(f.scratch, 'verify-julia', 'link'));
  f.idle();
  apply(linked, plan(linked));
  apply(f.config, plan(f.config));
  for (const path of ['julia-x/keep', `${encodePath(f.trees)}-gone/keep`, 'abc/run/keep', 'empty']) {
    assert.equal(existsSync(join(elsewhere, path)), true, path);
  }
});

test('a symlinked worktree folder is refused', t => {
  const f = fixture(t);
  const done = f.tree('done');
  const alias = join(f.base, 'trees-link');
  symlinkSync(f.trees, alias);
  f.idle();
  apply({ ...f.config, worktreeRoots: [alias] }, plan({ ...f.config, worktreeRoots: [alias] }));
  assert.equal(existsSync(done), true);
});

test('a recent change deep in installed packages means somebody is working', t => {
  const f = fixture(t);
  const busy = f.tree('busy');
  write(join(busy, 'node_modules', 'a', 'b', 'c.js'));
  f.idle();
  writeFileSync(join(busy, 'node_modules', 'a', 'b', 'c.js'), 'new');
  apply(f.config, plan(f.config));
  assert.equal(existsSync(busy), true);
});

test('whatever changes between listing and removing stops the removal', async t => {
  const f = fixture(t);
  const touched = f.tree('touched');
  write(join(touched, 'node_modules', 'a', 'b.js'));
  const entered = f.tree('entered');
  const committed = f.tree('committed', '-b', 'committed');
  const reopened = f.tree('reopened', '-b', 'reopened');
  const temp = join(f.tmp, 'julia-temp');
  write(join(temp, 'deep', 'file'));
  f.idle();
  const planned = plan(f.config);
  assert.equal(planned.targets.length, 5);

  writeFileSync(join(touched, 'node_modules', 'a', 'b.js'), 'new');
  const process_ = spawn('sleep', ['60'], { cwd: entered, stdio: 'ignore' });
  t.after(() => process_.kill());
  await new Promise(resolve => process_.once('spawn', resolve));
  git(committed, 'commit', '-q', '--allow-empty', '-m', 'only here');
  age(join(f.main, '.git'));
  f.setPulls([{ number: 1, headRefName: 'reopened', headRefOid: 'x', state: 'OPEN', isCrossRepository: false }]);
  writeFileSync(join(temp, 'deep', 'file'), 'new');

  const result = apply(f.config, planned);
  for (const path of [touched, entered, committed, reopened, temp]) {
    assert.equal(existsSync(path), true, path);
    assert.equal(about(result.needsHuman, path).length, 1, path);
  }
});

test('a branch deleted on origin no longer counts, whatever the fetch settings say', t => {
  const f = fixture(t);
  const gone = f.tree('gone', '-b', 'gone');
  git(gone, 'commit', '-q', '--allow-empty', '-m', 'work');
  git(gone, 'push', '-q', 'origin', 'gone');
  git(f.main, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  git(f.origin, 'update-ref', '-d', 'refs/heads/gone');
  f.run();
  assert.equal(existsSync(gone), true);
});

test('a finished pull request covers its own head commit and nothing else', t => {
  const f = fixture(t);
  const merged = f.tree('merged', '-b', 'merged');
  git(merged, 'commit', '-q', '--allow-empty', '-m', 'squashed');
  const behind = f.tree('behind', '-b', 'behind');
  git(behind, 'commit', '-q', '--allow-empty', '-m', 'first');
  const first = git(behind, 'rev-parse', 'HEAD').trim();
  git(behind, 'commit', '-q', '--allow-empty', '-m', 'second');
  const second = git(behind, 'rev-parse', 'HEAD').trim();
  git(behind, 'reset', '-q', '--hard', first);
  const other = f.tree('other', '-b', 'other');
  git(other, 'commit', '-q', '--allow-empty', '-m', 'other');
  const pull = (headRefName: string, headRefOid: string): Pull => ({ number: 1, headRefName, headRefOid, state: 'MERGED', isCrossRepository: false });
  f.setPulls([pull('merged', git(merged, 'rev-parse', 'HEAD').trim()), pull('behind', second), pull('unrelated', git(other, 'rev-parse', 'HEAD').trim())]);
  f.run();
  assert.deepEqual([merged, behind, other].map(path => existsSync(path)), [false, true, true]);
});

test('no worktree is removed when GitHub cannot be read or origin is another repository', t => {
  const f = fixture(t);
  const done = f.tree('done');
  f.idle();
  const failing = { ...f.config, pulls: () => { throw new Error('API rate limit exceeded'); } };
  const result = apply(failing, plan(failing));
  assert.equal(result.unreadable.length, 1);
  const wrong = { ...f.config, origin: '/somewhere/else.git' };
  assert.equal(apply(wrong, plan(wrong)).unreadable.length, 1);
  assert.equal(existsSync(done), true);
});

test('only session folders of Julia folders that are gone are removed', t => {
  const f = fixture(t);
  const named = (path: string) => join(f.sessions, encodePath(path));
  const julia = named(join(f.trees, 'removed'));
  const scratch = named(join(f.scratch, 'removed'));
  const others = [
    named(join(f.base, 'home', '.t3', 'worktrees', 'Moneypenny', 'removed')),
    named(join(f.scratch, 'moneypenny-review')),
    named(join(f.base, 'removed')),
  ];
  for (const path of [julia, scratch, ...others]) write(join(path, 'file'));
  f.run();
  assert.deepEqual([julia, scratch].map(path => existsSync(path)), [false, false]);
  assert.deepEqual(others.map(path => existsSync(path)), [true, true, true]);
});

test('temp and test folders: old ones go, ones holding a git checkout stay', t => {
  const f = fixture(t);
  const old = join(f.tmp, 'julia-old');
  const checkout = join(f.tmp, 'julia-checkout');
  const run = join(f.scratch, 'verify-julia', 'abc', 'run');
  write(join(old, 'file'));
  write(join(checkout, 'deep', '.git', 'HEAD'));
  write(join(run, 'file'));
  const result = f.run();
  assert.deepEqual([old, run, dirname(run), checkout].map(path => existsSync(path)), [false, false, false, true]);
  assert.equal(about(result.needsHuman, checkout).length, 1);
});

test('git variables in the environment do not redirect the cleaner', t => {
  const f = fixture(t);
  const done = f.tree('done');
  f.idle();
  process.env.GIT_DIR = f.origin;
  t.after(() => { delete process.env.GIT_DIR; });
  assert.deepEqual(apply(f.config, plan(f.config)).unreadable, []);
  assert.equal(existsSync(done), false);
});

test('logs and the package store are left alone', t => {
  const f = fixture(t);
  write(join(f.logs, 'old.log'));
  f.run();
  assert.equal(existsSync(join(f.logs, 'old.log')), true);
  for (const file of ['clean-server.ts', 'clean-server-run.ts']) {
    assert.doesNotMatch(readFileSync(join(import.meta.dirname, file), 'utf8'), /'prune'\]|userdata/, file);
  }
});
