// What `pnpm clean-server` does to a real disk. Each case builds its own folders, and a git
// repository where one is needed, then runs the cleaner on them.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync, type Stats,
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
function age(path: string | Buffer, hours = 100) {
  const at = new Date(Date.now() - hours * 3_600_000);
  if (lstatSync(path).isDirectory()) {
    for (const name of readdirSync(path, { encoding: 'buffer' })) age(Buffer.concat([Buffer.from(path), Buffer.from('/'), name]), hours);
  }
  lutimesSync(path, at, at);
}

function fixture(t: TestContext) {
  mkdirSync(scratchDir, { recursive: true });
  const base = realpathSync(mkdtempSync(join(scratchDir, 'cs-test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const main = join(base, 'main');
  git(base, 'init', '-q', '-b', 'main', main);
  git(main, 'commit', '-q', '--allow-empty', '-m', 'first');
  const worktreeHome = join(base, 'home', '.t3', 'worktrees', 'julia-next');
  const tmp = join(base, 'tmp');
  const sessions = join(tmp, 'claude');
  const scratch = join(base, 'scratch');
  const runs = join(scratch, 'verify-julia', '0123456789abcdef');
  for (const folder of [worktreeHome, sessions, runs]) mkdirSync(folder, { recursive: true });
  const origin = join(base, 'origin.git');
  git(base, 'init', '-q', '--bare', origin);
  git(main, 'remote', 'add', 'origin', origin);
  write(join(main, '.gitignore'), 'node_modules/\n.next/\nbuild/\n*.log\nnext-env.d.ts\n*.tsbuildinfo\n.emulators-*\n.e2e*\n');
  // Tracked, so git lists what is ignored beneath each folder and not the folder itself.
  for (const folder of ['.agents/skills/verify-julia', 'other']) write(join(main, folder, 'tracked'));
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'ignore');
  git(main, 'push', '-q', 'origin', 'main');
  const pulls: Pull[] = [];
  /** A worktree on its own branch with one commit, and a merged pull request ending there. */
  const finished = (name: string, state = 'MERGED') => {
    const path = join(worktreeHome, name);
    git(main, 'worktree', 'add', '-q', '-b', name, path);
    git(path, 'commit', '-q', '--allow-empty', '-m', name);
    pulls.push({ number: pulls.length + 1, headRefName: name, headRefOid: git(path, 'rev-parse', 'HEAD').trim(), state, isCrossRepository: false });
    return path;
  };
  const config: Config = { origin: [origin], pulls: () => pulls, repo: main, worktreeHome, tmp, sessions, sessionPrefixes: sessionPrefixes(join(base, 'home'), scratch), scratch };
  const temp = (suffix = 'Aa1111') => join(tmp, `firebase-session-${suffix}`);
  const run = (suffix = 'abc123') => join(runs, `2026-12-01T00-00-00-000Z-${suffix}`);
  const idle = () => age(base);
  const clean = (next: Config = config) => {
    idle();
    return apply(next, plan(next));
  };
  return { pulls, finished, origin, base, main, worktreeHome, tmp, sessions, scratch, runs, config, temp, run, idle, clean };
}

const about = (lines: string[], text: string) => lines.filter(line => line.includes(text));
const targets = (config: Config) => plan(config).targets.map(target => target.path).sort();

test('old test output and old named temp folders are removed, with the emptied checkout folder', t => {
  const f = fixture(t);
  write(join(f.run(), 'server.log'));
  write(join(f.temp(), 'firebase-tools.json'));
  const result = f.clean();
  assert.deepEqual(result.needsHuman, []);
  assert.deepEqual([f.run(), f.runs, f.temp()].map(path => existsSync(path)), [false, false, false]);
});

test('anything younger than 2 days, or named otherwise, is not removed', t => {
  const f = fixture(t);
  const young = f.temp('Young1');
  const others = [join(f.tmp, 'julia-review-765'), join(f.tmp, 'firebase-session-toolong1'), join(f.runs, 'notes'), join(f.scratch, 'verify-julia', 'mine', '2026-12-01T00-00-00-000Z-abc123')];
  for (const path of [young, ...others]) write(join(path, 'file'));
  f.idle();
  age(young, 47);
  assert.deepEqual(targets(f.config), []);
  apply(f.config, plan(f.config));
  for (const path of [young, ...others]) assert.equal(existsSync(path), true, path);
});

test('unfinished worktrees, sessions and scratch folders are only reported, with size and age', t => {
  const f = fixture(t);
  const tree = join(f.worktreeHome, 't3-done');
  git(f.main, 'worktree', 'add', '-q', '-b', 'unfinished', tree);
  const session = join(f.sessions, encodePath(join(f.worktreeHome, 'removed')));
  const scratch = join(f.scratch, 'proof');
  const review = join(f.tmp, 'julia-review-765');
  const stray = join(f.worktreeHome, 'stray');
  const theirs = join(f.sessions, '-home-u--t3-worktrees-Moneypenny-t3-a');
  for (const path of [session, scratch, review, stray, theirs]) write(join(path, 'file'));
  const result = f.clean();
  for (const path of [tree, session, scratch, review, stray]) {
    assert.equal(existsSync(path), true, path);
    const lines = about(result.needsHuman, `${path}: `);
    assert.equal(lines.length, 1, path);
    assert.match(lines[0], /, \d+\.\d+ [MG]B, 4d old$/);
  }
  assert.equal(existsSync(theirs), true);
  assert.deepEqual(about(result.needsHuman, 'Moneypenny'), []);
});

test('a git checkout or a bare repository inside keeps a folder', t => {
  const f = fixture(t);
  write(join(f.temp('Check1'), 'deep', '.git'), 'gitdir: elsewhere');
  git(f.base, 'init', '-q', '--bare', join(f.temp('Bare11'), 'deep', 'repo.git'));
  git(f.base, 'init', '-q', '--bare', f.run());
  const result = f.clean();
  for (const path of [f.temp('Check1'), f.temp('Bare11'), f.run()]) {
    assert.equal(existsSync(path), true, path);
    assert.equal(about(result.needsHuman, `${path}: not removed`).length, 1, path);
  }
});

test('a symlink is refused: as the target, as its parent, and as a folder to read', t => {
  const f = fixture(t);
  const elsewhere = join(f.base, 'elsewhere');
  write(join(elsewhere, 'firebase-session-Aa1111', 'keep'));
  write(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep'));
  symlinkSync(elsewhere, f.temp('Link11'));
  symlinkSync(elsewhere, join(f.scratch, 'verify-julia', 'fedcba9876543210'));
  symlinkSync(elsewhere, join(f.base, 'tmp-link'));
  f.clean();
  f.clean({ ...f.config, tmp: join(f.base, 'tmp-link') });
  assert.equal(existsSync(join(elsewhere, 'firebase-session-Aa1111', 'keep')), true);
  assert.equal(existsSync(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep')), true);
});

test('a symlink swapped in after listing stops the removal', t => {
  const f = fixture(t);
  write(join(f.temp(), 'file'));
  write(join(f.run(), 'file'));
  const elsewhere = join(f.base, 'elsewhere');
  write(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep'));
  write(join(elsewhere, 'keep'));
  f.idle();
  const planned = plan(f.config);
  assert.equal(planned.targets.length, 2);
  renameSync(f.temp(), join(f.base, 'moved-temp'));
  symlinkSync(elsewhere, f.temp());
  renameSync(f.runs, join(f.base, 'moved-runs'));
  symlinkSync(elsewhere, f.runs);
  const result = apply(f.config, planned);
  assert.equal(existsSync(join(elsewhere, 'keep')), true);
  assert.equal(existsSync(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep')), true);
  assert.equal(readlinkSync(f.temp()), elsewhere);
  assert.equal(result.needsHuman.filter(line => line.includes('not removed')).length, 2);
});

test('a change after listing stops the removal', t => {
  const f = fixture(t);
  write(join(f.temp(), 'deep', 'file'));
  f.idle();
  const planned = plan(f.config);
  writeFileSync(join(f.temp(), 'deep', 'file'), 'new');
  assert.equal(about(apply(f.config, planned).needsHuman, 'changed since').length, 1);
  assert.equal(existsSync(f.temp()), true);
});

test('another device inside, or a mount point at or under it, keeps a folder', t => {
  const f = fixture(t);
  const [inner, bound, top] = [f.temp('Inner1'), f.temp('Bound1'), f.temp('Topdev')];
  for (const path of [inner, bound, top]) write(join(path, 'mnt', 'file'));
  const config: Config = {
    ...f.config,
    lstat: path => {
      const info = lstatSync(path);
      if (String(path) === join(inner, 'mnt') || String(path) === top) info.dev += 1;
      return info as Stats;
    },
    mounts: () => ['/', join(bound, 'mnt')],
  };
  const result = f.clean(config);
  for (const path of [inner, bound, top]) {
    assert.equal(existsSync(path), true, path);
    assert.equal(about(result.needsHuman, `${path}: not removed`).length, 1, path);
  }
});

test('a name that is not UTF-8 is skipped and reported', t => {
  const f = fixture(t);
  mkdirSync(f.temp(), { recursive: true });
  const raw = Buffer.concat([Buffer.from(`${f.temp()}/raw-`), Buffer.from([0x80])]);
  writeFileSync(raw, 'x');
  const top = Buffer.concat([Buffer.from(`${f.scratch}/raw-`), Buffer.from([0x80])]);
  mkdirSync(top);
  const result = f.clean();
  assert.equal(existsSync(raw), true);
  assert.equal(existsSync(top), true);
  assert.equal(about(result.needsHuman, 'valid UTF-8').length, 2);
});

async function running(t: TestContext, command: string, args: string[], options: { cwd?: string } = {}) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(resolve => child.stdout.once('data', resolve));
  return child;
}

/** A process that maps `file` and then holds no descriptor on it, so only its maps show it. */
async function mapping(t: TestContext, file: string) {
  // Python's own mmap keeps a descriptor, so the call is made directly.
  const child = await running(t, 'python3', ['-I', '-c', [
    'import ctypes, os, sys, time',
    'libc = ctypes.CDLL(None)',
    'libc.mmap.restype = ctypes.c_void_p',
    'libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_long]',
    'fd = os.open(sys.argv[1], os.O_RDONLY)',
    'libc.mmap(None, 4096, 1, 2, fd, 0)',
    'os.close(fd)',
    'print("ready", flush=True)',
    'time.sleep(60)',
  ].join('\n'), file]);
  const held = readdirSync(`/proc/${child.pid}/fd`).map(fd => readlinkSync(`/proc/${child.pid}/fd/${fd}`));
  assert.ok(!held.includes(file), 'no descriptor, only the mapping');
}

test('a folder a process is in, has open, or has only mapped is not removed', async t => {
  const f = fixture(t);
  const [inside, opened, mapped] = [f.temp('Cwd111'), f.temp('Open11'), f.temp('Maps11')];
  for (const path of [inside, opened, mapped]) write(join(path, 'data'), 'x'.repeat(8192));
  f.idle();
  await running(t, 'sh', ['-c', 'echo ready; exec sleep 60'], { cwd: inside });
  await running(t, 'sh', ['-c', 'exec 3<"$1"; echo ready; exec sleep 60', 'sh', join(opened, 'data')]);
  await mapping(t, join(mapped, 'data'));
  apply(f.config, plan(f.config));
  assert.deepEqual([inside, opened, mapped].map(path => existsSync(path)), [true, true, true]);
});

test('a finished worktree is removed, with its installed packages and generated files', t => {
  const f = fixture(t);
  const merged = f.finished('merged');
  const closed = f.finished('closed', 'CLOSED');
  for (const name of ['node_modules/a/i.js', '.next/x', 'next-env.d.ts', 'tsconfig.tsbuildinfo', 'firebase-debug.log', '.emulators-1.json']) write(join(merged, name));
  f.idle();
  const planned = plan(f.config);
  assert.deepEqual(planned.targets.map(target => target.path).sort(), [closed, merged]);
  assert.deepEqual(apply(f.config, planned).needsHuman, []);
  assert.deepEqual([merged, closed].map(path => existsSync(path)), [false, false]);
  assert.match(git(f.main, 'branch', '--list', 'merged'), /merged/, 'the branch stays');
});

const E2E = '.agents/skills/verify-julia/.e2e';

test('browser-test output in the one folder it is written to does not keep a worktree', t => {
  const f = fixture(t);
  const path = f.finished('work');
  write(join(path, E2E, 'results', 'report.json'));
  assert.deepEqual(f.clean().needsHuman, []);
  assert.equal(existsSync(path), false);
});

/** Each breaks exactly one condition of an otherwise finished worktree. */
const spoiled: [string, RegExp, (path: string, f: ReturnType<typeof fixture>) => void][] = [
  ['a later unpushed commit', /not the PR's head/, path => git(path, 'commit', '-q', '--allow-empty', '-m', 'later')],
  ['an open pull request', /PR #9 is open/, (_, f) => f.pulls.push({ ...f.pulls[0], number: 9, state: 'OPEN' })],
  ['no pull request', /no merged or closed PR/, (_, f) => f.pulls.splice(0)],
  ['an untracked file', /uncommitted/, path => write(join(path, 'draft'))],
  ['an ignored file in build/', /ignored files would be lost: build/, path => write(join(path, 'build', 'draft'))],
  ['an .e2e folder elsewhere', /ignored files would be lost: other\/\.e2e\//, path => write(join(path, 'other', '.e2e', 'x'))],
  ['an .e2e folder at the root', /ignored files would be lost: \.e2e\//, path => write(join(path, '.e2e', 'x'))],
  ['a folder named like the test output', /ignored files would be lost/, path => write(join(path, `${E2E}-keep`, 'x'))],
  ['a symlink where the test output goes', /ignored files would be lost/, (path, f) => symlinkSync(f.scratch, join(path, E2E))],
  ['a file where the test output goes', /ignored files would be lost/, path => write(join(path, E2E))],
  ['installed packages below the root', /ignored files would be lost/, path => write(join(path, 'sub', 'node_modules', 'x'))],
  ['an assume-unchanged file', /ignore edits/, path => git(path, 'update-index', '--assume-unchanged', '.gitignore')],
  ['a skip-worktree file', /ignore edits/, path => git(path, 'update-index', '--skip-worktree', '.gitignore')],
  ['a nested repository', /git checkout/, path => git(path, 'init', '-q', join(path, 'node_modules', 'inner'))],
  ['a bare repository', /bare git repository/, path => git(path, 'init', '-q', '--bare', join(path, 'node_modules', 'inner.git'))],
  ['a nested worktree', /another worktree/, (path, f) => git(f.main, 'worktree', 'add', '-q', '--detach', join(path, 'node_modules', 'wt'))],
  ['a commit only its own history holds', /found nowhere else/, path => {
    const branch = git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    const start = branch === 'HEAD' ? git(path, 'rev-parse', 'HEAD').trim() : branch;
    git(path, 'checkout', '-q', '--detach');
    git(path, 'commit', '-q', '--allow-empty', '-m', 'aside');
    git(path, 'checkout', '-q', start);
  }],
  ['a ref of its own', /found nowhere else/, path => git(path, 'update-ref', 'refs/worktree/keep', 'HEAD')],
  ['a lock', /locked/, (path, f) => git(f.main, 'worktree', 'lock', path)],
  ['another repository behind it', /another repository/, (path, f) => {
    const other = join(f.base, 'other');
    git(f.base, 'clone', '-q', f.origin, other);
    writeFileSync(join(path, '.git'), `gitdir: ${join(other, '.git')}\n`);
  }],
];

for (const [what, reason, spoil] of spoiled) {
  test(`a worktree with ${what} is kept, with the reason`, t => {
    const f = fixture(t);
    const path = f.finished('work');
    spoil(path, f);
    const result = f.clean();
    assert.equal(existsSync(path), true);
    const lines = about(result.needsHuman, `${path}: worktree`);
    assert.equal(lines.length, 1);
    assert.match(lines[0], reason);
  });
}

/** A worktree with a detached HEAD at `commit`, as a review makes. */
function review(f: ReturnType<typeof fixture>, name = 'review', commit = 'origin/main') {
  const path = join(f.worktreeHome, name);
  git(f.main, 'worktree', 'add', '-q', '--detach', path, commit);
  return path;
}

test('a detached worktree whose commit is on a branch of origin is removed', t => {
  const f = fixture(t);
  git(f.main, 'checkout', '-q', '-b', 'topic');
  git(f.main, 'commit', '-q', '--allow-empty', '-m', 'topic');
  git(f.main, 'push', '-q', 'origin', 'topic');
  git(f.main, 'checkout', '-q', 'main');
  const onMain = review(f, 'on-main');
  const onTopic = review(f, 'on-topic', 'topic');
  write(join(onTopic, 'node_modules', 'a'));
  assert.deepEqual(f.clean().needsHuman, []);
  assert.deepEqual([onMain, onTopic].map(path => existsSync(path)), [false, false]);
});

const ABOUT_PULLS = ['a later unpushed commit', 'an open pull request', 'no pull request'];

for (const [what, reason, spoil] of spoiled.filter(([what]) => !ABOUT_PULLS.includes(what))) {
  test(`a detached worktree with ${what} is kept, with the reason`, t => {
    const f = fixture(t);
    const path = review(f);
    spoil(path, f);
    const result = f.clean();
    assert.equal(existsSync(path), true);
    const lines = about(result.needsHuman, `${path}: worktree (detached)`);
    assert.equal(lines.length, 1);
    assert.match(lines[0], reason);
  });
}

const detachedOnly: [string, RegExp, (path: string, f: ReturnType<typeof fixture>) => void][] = [
  ['a commit that was never pushed', /not on a branch of origin/, path => git(path, 'commit', '-q', '--allow-empty', '-m', 'local')],
  ['a commit whose branch origin has deleted', /not on a branch of origin/, (path, f) => {
    git(path, 'commit', '-q', '--allow-empty', '-m', 'gone');
    git(path, 'push', '-q', 'origin', 'HEAD:refs/heads/gone');
    git(f.origin, 'update-ref', '-d', 'refs/heads/gone');
  }],
  ['an origin that cannot be asked', /could not be checked/, (_, f) => renameSync(f.origin, `${f.origin}-away`)],
  ['a half-done rebase', /half done/, path => write(join(git(path, 'rev-parse', '--absolute-git-dir').trim(), 'rebase-merge', 'head-name'))],
];

for (const [what, reason, spoil] of detachedOnly) {
  test(`a detached worktree with ${what} is kept, with the reason`, t => {
    const f = fixture(t);
    const path = review(f);
    spoil(path, f);
    const result = f.clean();
    assert.equal(existsSync(path), true);
    assert.match(about(result.needsHuman, `${path}: worktree (detached)`)[0], reason);
  });
}

test('a detached worktree that is recent, in use or replaced after listing is kept', async t => {
  const f = fixture(t);
  const [recent, mapped, swapped] = ['recent', 'mapped', 'swapped'].map(name => review(f, name));
  write(join(recent, 'node_modules', 'a'));
  write(join(mapped, 'node_modules', 'data'), 'x'.repeat(8192));
  f.idle();
  age(join(recent, 'node_modules', 'a'), 47);
  const planned = plan(f.config);
  assert.deepEqual(planned.targets.map(target => target.path).sort(), [mapped, swapped]);
  await mapping(t, join(mapped, 'node_modules', 'data'));
  const elsewhere = join(f.base, 'elsewhere');
  renameSync(swapped, elsewhere);
  symlinkSync(elsewhere, swapped);
  apply(f.config, planned);
  for (const path of [recent, mapped, swapped]) assert.equal(existsSync(path), true, path);
  assert.equal(existsSync(join(elsewhere, '.git')), true);
});

test('a worktree changed in the last 2 days, deep in installed packages, is kept', t => {
  const f = fixture(t);
  const path = f.finished('work');
  write(join(path, 'node_modules', 'a', 'b', 'c'));
  f.idle();
  age(join(path, 'node_modules', 'a', 'b', 'c'), 47);
  assert.deepEqual(targets(f.config), []);
  assert.equal(about(plan(f.config).needsHuman, 'changed in the last 2 days').length, 1);
});

test('no worktree goes when GitHub cannot be read, origin is wrong, or the command runs in it', t => {
  const f = fixture(t);
  const path = f.finished('work');
  f.idle();
  const failing = { ...f.config, pulls: () => { throw new Error('API rate limit exceeded'); } };
  assert.deepEqual(plan(failing).targets, []);
  assert.equal(apply(failing, plan(failing)).unreadable.length, 1);
  for (const config of [{ ...f.config, origin: ['https://example.invalid/x.git'] }, { ...f.config, repo: path }]) apply(config, plan(config));
  assert.equal(existsSync(path), true);
});

test('what changes after listing stops a worktree removal', async t => {
  const f = fixture(t);
  const [committed, reopened, mapped, swapped, written, unreadable] = ['committed', 'reopened', 'mapped', 'swapped', 'written', 'unreadable'].map(name => f.finished(name));
  write(join(mapped, 'node_modules', 'data'), 'x'.repeat(8192));
  f.idle();
  const planned = plan(f.config);
  assert.equal(planned.targets.length, 6);
  git(committed, 'commit', '-q', '--allow-empty', '-m', 'later');
  f.pulls.push({ ...f.pulls[1], number: 9, state: 'OPEN' });
  await mapping(t, join(mapped, 'node_modules', 'data'));
  const elsewhere = join(f.base, 'elsewhere');
  renameSync(swapped, elsewhere);
  symlinkSync(elsewhere, swapped);
  write(join(written, 'node_modules', 'new'));
  const only = (name: string) => ({ ...planned, targets: planned.targets.filter(target => target.path.endsWith(name)) });
  const down = { ...f.config, pulls: () => { throw new Error('API rate limit exceeded'); } };
  assert.equal(about(apply(down, only('unreadable')).needsHuman, 'rate limit').length, 1);
  const result = apply(f.config, { ...planned, targets: planned.targets.filter(target => target.path !== unreadable) });
  for (const path of [committed, reopened, mapped, swapped, written, unreadable]) assert.equal(existsSync(path), true, path);
  assert.equal(result.needsHuman.filter(line => line.includes('not removed') || line.includes('could not remove')).length, 5);
  assert.equal(existsSync(join(elsewhere, '.git')), true);
});

test('only lines older than 3 days count for the check', t => {
  const f = fixture(t);
  const [old, young] = [join(f.scratch, 'old'), join(f.scratch, 'young')];
  for (const path of [old, young]) write(join(path, 'file'));
  f.idle();
  age(old, 73);
  age(young, 71);
  const result = plan(f.config);
  assert.equal(about(result.fresh, `${young}: `).length, 1);
  assert.equal(about(result.fresh, `${old}: `).length, 0);
  assert.equal(about(result.needsHuman, `${old}: `).length, 1);
});

/** Every path under `folder` with its time of last change. */
function snapshot(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort()
    .map(name => `${name} ${lstatSync(join(folder, name)).mtimeMs}`);
}

test('listing writes nothing: refs, worktrees and files are as they were', t => {
  const f = fixture(t);
  git(f.main, 'push', '-q', 'origin', 'main', 'main:gone');
  git(f.origin, 'update-ref', '-d', 'refs/heads/gone');
  git(f.main, 'worktree', 'add', '-q', '--detach', join(f.worktreeHome, 't3-a'));
  write(join(f.temp(), 'file'));
  f.idle();
  const refs = () => git(f.main, 'for-each-ref', '--format=%(refname) %(objectname)');
  const before = { refs: refs(), files: snapshot(f.base) };
  assert.match(before.refs, /refs\/remotes\/origin\/gone/);
  assert.equal(targets(f.config).length, 2);
  assert.deepEqual({ refs: refs(), files: snapshot(f.base) }, before);
});
