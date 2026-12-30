// What `pnpm clean-server` does to a real disk. Each case builds its own folders and git
// repositories and runs the cleaner on them. What GitHub would answer, and which processes to
// look at, are passed in as plain data.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync, type Stats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';

import { encodePath, exitFor, parseArgs, sessionPrefixes, type Pull } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { markDisposable, TEST_OWNER } from './julia-tmp.ts';
import { testFolder } from './test-folder.ts';
import { SHARED_DISK } from './scratch-dir.mjs';

const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), ...identity } as unknown as NodeJS.ProcessEnv;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const head = (cwd: string) => git(cwd, 'rev-parse', 'HEAD').trim();
const adminDir = (tree: string) => git(tree, 'rev-parse', '--absolute-git-dir').trim();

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
  const base = realpathSync(testFolder(t, 'cs-test-'));
  const main = join(base, 'main');
  const origin = join(base, 'origin.git');
  git(base, 'init', '-q', '-b', 'main', main);
  git(base, 'init', '-q', '--bare', origin);
  git(main, 'remote', 'add', 'origin', origin);
  write(join(main, '.gitignore'), 'node_modules/\n.next/\nbuild/\n*.log\nnext-env.d.ts\n*.tsbuildinfo\n.emulators-*\n.e2e*\nformal/.tools/\nformal/recipes/Recipes_TTrace_*\nformal/recipes/states/\n');
  // Tracked, so git lists what is ignored beneath each folder and not the folder itself.
  for (const folder of ['.agents/skills/verify-julia', 'formal/recipes', 'other']) write(join(main, folder, 'tracked'));
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'first');
  git(main, 'push', '-q', 'origin', 'main');
  const worktreeHome = join(base, 'home', '.t3', 'worktrees', 'julia-next');
  const tmp = join(base, 'tmp');
  const sessions = join(tmp, 'claude');
  const scratch = join(base, 'scratch');
  const runs = join(scratch, 'verify-julia', '0123456789abcdef');
  for (const folder of [worktreeHome, sessions, runs]) mkdirSync(folder, { recursive: true });

  const pulls: Pull[] = [];
  const onMain = new Set([head(main)]);
  const prHeads = new Set<string>();
  /** Commits a pull request holds below its head, and the tips of the branches on GitHub. */
  const inPulls = new Set<string>();
  const tips = new Set<string>();
  const asked: string[] = [];
  const pids: string[] = [];
  /** What the questions about commits are answered with. An unknown commit is not found. */
  const ask = (path: string): unknown => {
    asked.push(path);
    const pair = /compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(path);
    if (pair) {
      try {
        git(main, 'merge-base', '--is-ancestor', pair[1], pair[2]);
        return { status: pair[1] === pair[2] ? 'identical' : 'ahead' };
      } catch {
        return { status: 'diverged' };
      }
    }
    if (path.includes('/matching-refs/')) return [...tips].map((sha, n) => ({ ref: `refs/heads/b${n}`, object: { sha } }));
    const sha = /[0-9a-f]{40}/.exec(path)![0];
    if (![onMain, prHeads, inPulls, tips].some(set => set.has(sha))) throw new Error('HTTP 404');
    if (path.includes('/compare/')) return { status: onMain.has(sha) ? 'behind' : 'diverged' };
    if (prHeads.has(sha)) return [{ number: 1, head: { sha } }];
    return inPulls.has(sha) ? [{ number: 1, head: { sha: 'f'.repeat(40) } }] : [];
  };
  const config: Config = {
    origin: [origin], pulls: () => pulls, ask, pids: () => pids, repo: main, worktreeHome, tmp, sessions,
    sessionPrefixes: sessionPrefixes(join(base, 'home'), scratch), scratch, disks: [SHARED_DISK],
    // A test can date a file back, but not the making of a folder.
    born: path => lstatSync(path).mtimeMs,
  };

  /** A worktree on a branch whose one commit ends a merged pull request. */
  const finished = (name: string, state = 'MERGED') => {
    const commit = git(main, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', name).trim();
    git(main, 'branch', name, commit);
    const path = join(worktreeHome, name);
    git(main, 'worktree', 'add', '-q', path, name);
    pulls.push({ number: pulls.length + 1, headRefName: name, headRefOid: commit, state, isCrossRepository: false });
    prHeads.add(commit);
    return path;
  };
  /** A worktree with a detached HEAD at `commit`, as a review makes. */
  const review = (name = 'review', commit = 'main') => {
    const path = join(worktreeHome, name);
    git(main, 'worktree', 'add', '-q', '--detach', path, commit);
    return path;
  };
  const run = (suffix = 'abc123') => join(runs, `2026-12-01T00-00-00-000Z-${suffix}`);
  const idle = () => age(base);
  const clean = (next: Config = config) => {
    idle();
    return apply(next, plan(next));
  };
  return { base, main, origin, worktreeHome, tmp, sessions, scratch, runs, config, pulls, onMain, prHeads, inPulls, tips, asked, pids, finished, review, run, idle, clean };
}
type Fixture = ReturnType<typeof fixture>;

const about = (lines: string[], text: string) => lines.filter(line => line.includes(text));
const targets = (config: Config) => plan(config).targets.map(target => target.path).sort();

function kept(f: Fixture, path: string, reason: RegExp, config = f.config) {
  const result = f.clean(config);
  assert.equal(existsSync(path), true, path);
  const lines = about(result.refused, `${path}: worktree`);
  assert.equal(lines.length, 1, `${path} is listed once`);
  assert.match(lines[0], reason);
}

const ALLOWED = ['node_modules/a/i.js', '.next/x', 'next-env.d.ts', 'tsconfig.tsbuildinfo', 'firebase-debug.log', '.emulators-1.json', '.agents/skills/verify-julia/.e2e/report.json'];

test('a finished worktree and a reviewed commit on GitHub are removed, with what a build remakes', t => {
  const f = fixture(t);
  const merged = f.finished('merged');
  const closed = f.finished('closed', 'CLOSED');
  const onMain = f.review('on-main');
  git(f.main, 'commit', '-q', '--allow-empty', '-m', 'pr');
  f.prHeads.add(head(f.main));
  const prHead = f.review('pr-head');
  for (const name of ALLOWED) write(join(merged, name));
  const result = f.clean();
  assert.deepEqual(result.needsHuman, []);
  assert.deepEqual([merged, closed, onMain, prHead].map(path => existsSync(path)), [false, false, false, false]);
  assert.match(git(f.main, 'branch', '--list', 'merged'), /merged/, 'the branch stays');
});

const E2E = '.agents/skills/verify-julia/.e2e';
const otherCommit = (path: string) => git(path, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'aside').trim();

/** Each breaks exactly one condition of a worktree that could otherwise go. */
const spoiled: [string, RegExp, (path: string, f: Fixture) => void][] = [
  ['an untracked file', /uncommitted/, path => write(join(path, 'draft'))],
  ['a change hidden by a replace ref', /uncommitted/, path => {
    write(join(path, 'other', 'tracked'), 'changed');
    git(path, 'add', 'other/tracked');
    const pretend = git(path, 'commit-tree', git(path, 'write-tree').trim(), '-m', 'pretend').trim();
    git(path, 'replace', 'HEAD', pretend);
  }],
  ['an ignored file in build/', /ignored files would be lost: build/, path => write(join(path, 'build', 'draft'))],
  ['an .e2e folder elsewhere', /ignored files would be lost/, path => write(join(path, 'other', '.e2e', 'x'))],
  ['a folder named like the test output', /ignored files would be lost/, path => write(join(path, `${E2E}-keep`, 'x'))],
  ['a symlink where the test output goes', /ignored files would be lost/, (path, f) => symlinkSync(f.scratch, join(path, E2E))],
  ['installed packages below the root', /ignored files would be lost/, path => write(join(path, 'sub', 'node_modules', 'x'))],
  ['an assume-unchanged file', /ignore edits/, path => git(path, 'update-index', '--assume-unchanged', '.gitignore')],
  ['a skip-worktree file', /ignore edits/, path => git(path, 'update-index', '--skip-worktree', '.gitignore')],
  ['a nested repository', /git checkout/, path => git(path, 'init', '-q', join(path, 'node_modules', 'inner'))],
  ['a bare repository', /bare git repository/, path => git(path, 'init', '-q', '--bare', join(path, 'node_modules', 'inner.git'))],
  ['a nested worktree', /another worktree/, (path, f) => git(f.main, 'worktree', 'add', '-q', '--detach', join(path, 'node_modules', 'wt'))],
  ['a ref of its own', /refs of its own/, path => git(path, 'update-ref', 'refs/worktree/keep', 'HEAD')],
  ['a rewritten ref of its own', /refs of its own/, path => write(join(adminDir(path), 'refs', 'rewritten', 'onto'), head(path))],
  ['an ORIG_HEAD naming another commit', /ORIG_HEAD names a commit GitHub does not show/, path => write(join(adminDir(path), 'ORIG_HEAD'), `${otherCommit(path)}\n`)],
  ['a MERGE_HEAD', /half done/, path => write(join(adminDir(path), 'MERGE_HEAD'), `${head(path)}\n`)],
  ['a CHERRY_PICK_HEAD', /half done/, path => write(join(adminDir(path), 'CHERRY_PICK_HEAD'), `${head(path)}\n`)],
  ['a REBASE_HEAD', /half done/, path => write(join(adminDir(path), 'REBASE_HEAD'), `${head(path)}\n`)],
  ['a commit only its reflog remembers', /reflog names a commit GitHub does not show/, path => {
    const start = head(path);
    const branch = git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    git(path, 'checkout', '-q', '--detach');
    git(path, 'commit', '-q', '--allow-empty', '-m', 'aside');
    git(path, 'checkout', '-q', branch === 'HEAD' ? start : branch);
  }],
  ['another commit as the oldest old value in its reflog', /reflog names a commit GitHub does not show/, path => {
    const line = `${otherCommit(path)} ${head(path)} t <t@t> 1 +0000\tmoved\n`;
    write(join(adminDir(path), 'logs', 'HEAD'), line);
  }],
  ['a reflog line that cannot be read', /reflog cannot be read/, path => write(join(adminDir(path), 'logs', 'HEAD'), 'moved\n')],
  ['a fetched commit GitHub does not show', /FETCH_HEAD names a commit GitHub does not show/, path => write(join(adminDir(path), 'FETCH_HEAD'), `${otherCommit(path)}\tnot-for-merge\tbranch 'x' of elsewhere\n`)],
  ['a FETCH_HEAD that cannot be read', /FETCH_HEAD cannot be read/, path => write(join(adminDir(path), 'FETCH_HEAD'), 'moved\n')],
  ['an ORIG_HEAD that is not a commit', /ORIG_HEAD cannot be read/, path => write(join(adminDir(path), 'ORIG_HEAD'), 'moved\n')],
  ['no reflog to check', /reflog is missing/, path => rmSync(join(adminDir(path), 'logs'), { recursive: true })],
  ['a lock', /locked/, (path, f) => git(f.main, 'worktree', 'lock', path)],
  ['another repository behind it', /another repository/, (path, f) => {
    const other = join(f.base, 'other-clone');
    git(f.base, 'clone', '-q', f.origin, other);
    writeFileSync(join(path, '.git'), `gitdir: ${join(other, '.git')}\n`);
  }],
];

for (const [kind, make] of [['branch', (f: Fixture) => f.finished('work')], ['detached', (f: Fixture) => f.review('work')]] as const) {
  for (const [what, reason, spoil] of spoiled) {
    test(`a ${kind} worktree with ${what} is kept, with the reason`, t => {
      const f = fixture(t);
      const path = make(f);
      spoil(path, f);
      kept(f, path, reason);
    });
  }
}

test('a branch worktree goes only on the word of its pull request', t => {
  const f = fixture(t);
  const later = f.finished('later');
  git(later, 'commit', '-q', '--allow-empty', '-m', 'later');
  const none = f.finished('none');
  f.pulls.pop();
  const open = f.finished('open');
  f.pulls.push({ ...f.pulls[1], number: 9, state: 'OPEN' });
  kept(f, later, /commits that merged PR #1 does not/);
  kept(f, open, /PR #9 is open/);
  kept(f, none, /no merged or closed PR/);
});

test('a detached commit needs GitHub to show it, whatever local refs say', t => {
  const f = fixture(t);
  git(f.main, 'commit', '-q', '--allow-empty', '-m', 'local only');
  git(f.main, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(f.main, 'push', '-q', 'origin', 'HEAD:refs/heads/pushed');
  const path = f.review();
  kept(f, path, /does not show its commit/);
  kept(f, path, /could not be checked/, { ...f.config, ask: () => { throw new Error('rate limit'); } });
  for (const answer of [{}, { status: 'fine' }, null, { status: 'ahead' }]) kept(f, path, /does not show|could not be checked/, { ...f.config, ask: () => answer });
});

/** Commits once in `path` and goes back, so only its reflog and ORIG_HEAD name the commit. */
function visit(path: string) {
  const branch = git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  const start = head(path);
  git(path, 'commit', '-q', '--allow-empty', '-m', 'on the way');
  const passed = head(path);
  git(path, 'reset', '-q', '--hard', start);
  assert.equal(git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), branch);
  return passed;
}

for (const [where, set] of [['on main', 'onMain'], ['at the head of a pull request', 'prHeads'], ['inside a pull request', 'inPulls'], ['at a branch tip', 'tips']] as const) {
  test(`a worktree whose reflog and ORIG_HEAD name another commit ${where} is removed`, t => {
    const f = fixture(t);
    const paths = [f.finished('work'), f.review('review')];
    for (const path of paths) f[set].add(visit(path));
    const result = f.clean();
    assert.deepEqual(result.needsHuman, []);
    assert.deepEqual(paths.map(path => existsSync(path)), [false, false]);
  });
}

test('a commit GitHub cannot find keeps the worktree, and any other failure does too', t => {
  const f = fixture(t);
  const path = f.finished('work');
  const passed = visit(path);
  kept(f, path, new RegExp(`names a commit GitHub does not show \\(${passed.slice(0, 9)}\\)`));
  f.inPulls.add(passed);
  const only = (failure: Error | unknown) => ({
    ...f.config,
    ask: (question: string) => {
      if (!question.includes(passed)) return f.config.ask(question);
      if (failure instanceof Error) throw failure;
      return failure;
    },
  });
  kept(f, path, /does not show/, only(Object.assign(new Error('Command failed'), { stderr: 'gh: No commit found (HTTP 422)' })));
  kept(f, path, /could not be checked/, only(new Error('HTTP 502')));
  kept(f, path, /does not show|could not be checked/, only({ message: 'odd' }));
});

test('GitHub is asked once for each commit, and only for a worktree that passes everything else', t => {
  const f = fixture(t);
  const dirty = f.review('dirty');
  write(join(dirty, 'draft'));
  const fresh = f.review('fresh');
  const [one, two] = [f.finished('one'), f.finished('two')];
  const passed = visit(one);
  f.inPulls.add(passed);
  git(two, 'reset', '-q', '--hard', passed);
  git(two, 'reset', '-q', '--hard', f.pulls[1].headRefOid);
  f.idle();
  write(join(fresh, 'other', 'tracked'), 'tracked');
  const planned = plan(f.config);
  assert.deepEqual(planned.targets.map(target => target.path).sort(), [one, two]);
  assert.equal(new Set(f.asked).size, f.asked.length, f.asked.join('\n'));
});

test('a worktree outside the worktree folder is only reported', t => {
  const f = fixture(t);
  const path = join(f.base, 'elsewhere');
  git(f.main, 'worktree', 'add', '-q', '--detach', path, 'main');
  const result = f.clean();
  assert.equal(existsSync(path), true);
  const lines = about(result.needsHuman, `${path}: worktree`);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /outside the folders agents work in/);
});

test('a worktree changed in the last 2 days, deep in installed packages, is kept', t => {
  const f = fixture(t);
  const path = f.finished('work');
  const deep = join(path, 'node_modules', 'a', 'b', 'c');
  write(deep);
  f.idle();
  age(deep, 47);
  assert.deepEqual(targets(f.config), []);
  assert.equal(about(plan(f.config).refused, 'changed in the last 2 days').length, 1);
  age(deep, 49);
  assert.deepEqual(targets(f.config), [path]);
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

async function running(t: TestContext, f: Fixture, command: string, args: string[], options: { cwd?: string } = {}) {
  const child = spawn(command, args, { cwd: f.base, ...options, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(resolve => child.stdout.once('data', resolve));
  f.pids.push(String(child.pid));
  return child;
}

/** A process that maps `file` and then holds no descriptor on it, so only its maps show it. */
async function mapping(t: TestContext, f: Fixture, file: string) {
  // Python's own mmap keeps a descriptor, so the call is made directly.
  const child = await running(t, f, 'python3', ['-I', '-c', [
    'import ctypes, os, sys, time',
    'libc = ctypes.CDLL(None)',
    'libc.mmap.restype = ctypes.c_void_p',
    'libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_long]',
    'fd = os.open(sys.argv[1], os.O_RDONLY)',
    'libc.mmap(None, 4096, 1, 2, fd, 0)',
    'os.close(fd)',
    'print("ready", flush=True)',
    'time.sleep(60)',
  ].join('\n'), Buffer.from(file).toString('base64')].map((arg, index) => index === 2 ? arg.replace('sys.argv[1]', '__import__("base64").b64decode(sys.argv[1])') : arg));
  const held = readdirSync(`/proc/${child.pid}/fd`).map(fd => readlinkSync(`/proc/${child.pid}/fd/${fd}`));
  assert.ok(!held.includes(file), 'no descriptor, only the mapping');
}

test('a folder a process is in, has open, has mapped or names is not removed', async t => {
  const f = fixture(t);
  const [inside, opened, mapped, named, socket] = ['1', '2', '3', '4', '5'].map(n => f.run(`abc12${n}`));
  for (const path of [inside, opened, mapped, named, socket]) write(join(path, 'data'), 'x'.repeat(8192));
  f.idle();
  await running(t, f, 'sh', ['-c', 'echo ready; exec sleep 60'], { cwd: inside });
  await running(t, f, 'sh', ['-c', 'exec 3<"$1"; echo ready; exec sleep 60', 'sh', join(opened, 'data')]);
  await mapping(t, f, join(mapped, 'data'));
  await running(t, f, 'sh', ['-c', 'echo ready; sleep 60; true', 'sh', `--dir=${named}`]);
  await running(t, f, 'python3', ['-I', '-c', 'import socket,time\ns=socket.socket(socket.AF_UNIX)\ns.bind("s.sock")\ns.listen()\nprint("ready",flush=True)\ntime.sleep(60)'], { cwd: socket });
  age(socket);
  apply(f.config, plan(f.config));
  for (const path of [inside, opened, mapped, named, socket]) assert.equal(existsSync(path), true, path);
});

test('a mapped file is found under a path that holds a newline', async t => {
  const f = fixture(t);
  const path = f.review('a\nb');
  write(join(path, 'node_modules', 'data'), 'x'.repeat(8192));
  f.idle();
  await mapping(t, f, join(path, 'node_modules', 'data'));
  assert.deepEqual(targets(f.config), []);
});

type Entry = {
  pid: string; uid?: number; comm?: string; cgroup?: string; cmdline?: string; state?: string; sealed?: boolean;
  gids?: number[]; caps?: string; kernel?: boolean; started?: number;
};

const BOOTED = Math.floor(Date.now() / 1000) - 30 * 86_400;
const HZ = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));

/** Adds an entry to a process table on disk. A sealed one has memory maps that cannot be read. */
function enter(proc: string, entry: Entry) {
  const { pid, uid = process.getuid!(), comm = 'sh', cgroup = '0::/user.slice/x.scope', cmdline = comm, state = 'S', sealed } = entry;
  const gids = entry.gids ?? [uid === process.getuid!() ? process.getgid!() : uid];
  const dir = join(proc, pid);
  mkdirSync(join(dir, 'fd'), { recursive: true });
  // Field 22 is when it started, in clock ticks since boot. Without one, the entry has no start.
  const ticks = entry.started === undefined ? '' : ` ${'0 '.repeat(11)}${Math.round((entry.started / 1000 - BOOTED) * HZ)}`;
  write(join(dir, 'stat'), `${pid} (${comm}) ${state} 1 1 1 0 -1 ${entry.kernel ? 0x00200040 : 0x400000} 0${ticks}\n`);
  write(join(proc, 'stat'), `cpu 0\nbtime ${BOOTED}\n`);
  write(join(dir, 'status'), `Uid:\t${[uid, uid, uid, uid].join('\t')}\nGid:\t${Array(4).fill(gids[0]).join('\t')}\nGroups:\t${gids.join(' ')} \nCapEff:\t${entry.caps ?? (uid ? '0000000000000000' : '000001ffffffffff')}\n`);
  write(join(dir, 'comm'), `${comm}\n`);
  write(join(dir, 'cgroup'), `${cgroup}\n`);
  write(join(dir, 'cmdline'), `${cmdline}\0`);
  write(join(dir, 'maps'), '');
  if (sealed) chmodSync(join(dir, 'maps'), 0);
}

/** The group the test folders are said to belong to. No process is in it unless a case says so. */
const SHARED = 4242;

/**
 * The permissions the cases are written against, whatever this machine's own are: every folder
 * above the test folder is open to all, and the test folder to its owner and group only.
 */
const permissions = (base: string) => (path: string | Buffer) => {
  const info = lstatSync(path);
  if (`${base}/`.startsWith(`${path.toString().replace(/\/$/, '')}/`)) {
    info.mode = 0o040000 | (path.toString() === base ? 0o750 : 0o755);
    info.gid = SHARED;
  }
  return info as Stats;
};

/** A process table written on disk, and a cleaner that reads it. Entries are ours unless `uid` says otherwise. */
function table(f: Fixture, entries: Entry[]): Config & { proc: string } {
  const proc = mkdtempSync(join(f.base, 'proc-'));
  const owners = new Map<string, number>();
  for (const entry of entries) {
    enter(proc, entry);
    owners.set(join(proc, entry.pid), entry.uid ?? process.getuid!());
  }
  return { ...f.config, proc, pids: undefined, owner: dir => owners.get(dir) ?? process.getuid!(), lstat: permissions(f.base) };
}

const me = process.getuid!();
const service = (unit: string) => `0::/user.slice/user-${me}.slice/user@${me}.service/${unit}`;

/** Whether an old run folder and a finished worktree may both go, given these processes. */
function unused(t: TestContext, entries: (tree: string) => Entry[]) {
  const f = fixture(t);
  const tree = f.finished('work');
  write(join(f.run(), 'file'));
  const result = f.clean(table(f, entries(tree)));
  const left = [tree, f.run()].map(path => existsSync(path));
  return { left, result, tree };
}

const system = (unit: string) => `0::/system.slice/${unit}`;
const other = me + 1;
const sealedCases: [string, Partial<Entry> | Partial<Entry>[], boolean][] = [
  ['one of ours', {}, false],
  ['another user who cannot enter the folder', { uid: other }, true],
  ['another user in the folder\'s group', { uid: other, gids: [SHARED] }, false],
  ['another user allowed to read anything', { uid: other, caps: '0000000000000004' }, false],
  ['root in one of our sessions', { uid: 0, cgroup: `0::/user.slice/user-${me}.slice/session-1.scope` }, false],
  ['a root system service', { uid: 0, cgroup: system('cron.service') }, true],
  ['root in a service that also runs our processes', [{ uid: 0, cgroup: system('agents.service') }, { pid: '8', sealed: false, cgroup: system('agents.service') }], false],
  ['a kernel thread', { uid: 0, kernel: true }, true],
  ['one of ours that has exited', { state: 'Z' }, true],
  ['the user service manager', { comm: 'systemd', cgroup: service('init.scope') }, true],
  ['its PAM helper', { comm: '(sd-pam)', cgroup: service('init.scope') }, true],
  ['the gpg agent service', { comm: 'gpg-agent', cgroup: service('app.slice/gpg-agent.service') }, true],
  ['a shell in the service manager scope', { comm: 'sh', cgroup: service('init.scope') }, false],
  ['a process only named like the service manager', { comm: 'systemd' }, false],
];

for (const [what, entry, goes] of sealedCases) {
  test(`a process that cannot be read, ${what}, ${goes ? 'keeps nothing' : 'keeps everything'}`, { skip: me === 0 }, t => {
    const { left, result } = unused(t, () => [entry].flat().map(part => ({ pid: '7', sealed: true, ...part })));
    assert.deepEqual(left, [!goes, !goes]);
    assert.equal(about(result.refused, 'cannot prove unused').length, goes ? 0 : 2);
  });
}

test('the processes that block are named', { skip: me === 0 }, t => {
  const { result } = unused(t, () => [{ pid: '7', uid: 0, sealed: true, comm: 'dbus-daemon' }]);
  assert.equal(about(result.refused, 'pid 7, user 0, dbus-daemon: cannot be read').length, 2);
});

test('a root process whose command line names a worktree keeps it', t => {
  const { left } = unused(t, tree => [{ pid: '7', uid: 0, sealed: true, cgroup: system('backup.service'), cmdline: `tar\0${tree}` }]);
  assert.deepEqual(left, [true, false]);
});

test('listing runs nothing the repository is configured to run, and writes nothing', t => {
  const f = fixture(t);
  f.finished('work');
  f.review();
  write(join(f.run(), 'file'));
  const marker = join(f.base, 'ran');
  const hook = join(f.base, 'monitor.sh');
  write(hook, `#!/bin/sh\ntouch '${marker}'\n`);
  chmodSync(hook, 0o755);
  git(f.main, 'config', 'core.fsmonitor', hook);
  f.idle();
  const snapshot = () => readdirSync(f.base, { recursive: true, encoding: 'utf8' }).sort().map(name => `${name} ${lstatSync(join(f.base, name)).mtimeMs}`);
  const before = snapshot();
  assert.equal(targets(f.config).length, 3);
  assert.equal(existsSync(marker), false, 'the configured monitor did not run');
  assert.deepEqual(snapshot(), before);
});

test('old verify-julia runs are removed, with the emptied checkout folder', t => {
  const f = fixture(t);
  write(join(f.run(), 'server.log'));
  assert.deepEqual(f.clean().needsHuman, []);
  assert.deepEqual([f.run(), f.runs].map(path => existsSync(path)), [false, false]);
});

test('nothing under /tmp is removed, however it is named', t => {
  const f = fixture(t);
  const paths = ['firebase-session-Aa1111', 'playwright-artifacts-Aa1111', 'julia-review-765'].map(name => join(f.tmp, name));
  for (const path of paths) write(join(path, 'file'));
  f.clean();
  for (const path of paths) assert.equal(existsSync(path), true, path);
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
  const leftover = join(f.runs, '.clean-server-quarantine-abc');
  for (const path of [session, scratch, review, stray, theirs, leftover]) write(join(path, 'file'));
  const result = f.clean();
  for (const path of [tree, session, scratch, review, stray, leftover]) {
    assert.equal(existsSync(path), true, path);
    const lines = about(result.refused, `${path}: `);
    assert.equal(lines.length, 1, path);
    assert.match(lines[0], /, \d+\.\d+ [MG]B, 4d old$/);
  }
  assert.equal(existsSync(theirs), true);
  assert.deepEqual(about(result.refused, 'Moneypenny'), []);
});

test('only lines older than 3 days count for the check', t => {
  const f = fixture(t);
  const [old, young] = [join(f.base, 'old'), join(f.base, 'young')];
  for (const path of [old, young]) git(f.main, 'worktree', 'add', '-q', '--detach', path, 'main');
  f.idle();
  age(old, 73);
  age(young, 71);
  const result = plan(f.config);
  assert.equal(about(result.fresh, `${young}: `).length, 1);
  assert.equal(about(result.fresh, `${old}: `).length, 0);
  assert.equal(about(result.needsHuman, `${old}: `).length, 1);
});

test('a git checkout or a bare repository inside keeps a run folder', t => {
  const f = fixture(t);
  const [checkout, bare] = [f.run('abc121'), f.run('abc122')];
  write(join(checkout, 'deep', '.git'), 'gitdir: elsewhere');
  git(f.base, 'init', '-q', '--bare', join(bare, 'repo.git'));
  const result = f.clean();
  for (const path of [checkout, bare]) {
    assert.equal(existsSync(path), true, path);
    assert.equal(about(result.refused, `${path}: not removed`).length, 1, path);
  }
});

test('a symlinked cleanup folder, or one reached through a symlink, is not touched', t => {
  const f = fixture(t);
  const elsewhere = join(f.base, 'elsewhere');
  const name = '2026-12-01T00-00-00-000Z-abc123';
  write(join(elsewhere, name, 'keep'));
  symlinkSync(elsewhere, join(f.scratch, 'verify-julia', 'fedcba9876543210'));
  symlinkSync(f.scratch, join(f.base, 'scratch-link'));
  write(join(f.run(), 'keep'));
  f.clean({ ...f.config, scratch: join(f.base, 'scratch-link') });
  assert.equal(existsSync(join(f.run(), 'keep')), true);
  f.clean();
  assert.equal(existsSync(join(elsewhere, name, 'keep')), true);
});

test('a symlink swapped in after every check is moved back, and its target is untouched', t => {
  for (const swapParent of [false, true]) {
    const f = fixture(t);
    write(join(f.run(), 'file'));
    const elsewhere = join(f.base, 'elsewhere');
    write(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep'));
    write(join(elsewhere, 'keep'));
    let swapped = false;
    const config: Config = {
      ...f.config,
      rename: (from, to) => {
        if (!swapped) {
          swapped = true;
          const victim = swapParent ? f.runs : f.run();
          renameSync(victim, join(f.base, 'moved'));
          symlinkSync(elsewhere, victim);
        }
        renameSync(from, to);
      },
    };
    const result = f.clean(config);
    assert.equal(swapped, true);
    assert.equal(existsSync(join(elsewhere, 'keep')), true);
    assert.equal(existsSync(join(elsewhere, '2026-12-01T00-00-00-000Z-abc123', 'keep')), true);
    assert.equal(about(result.refused, 'replaced while').length, 1);
  }
});

test('a mount at, above or below a folder, or on the cleanup root, keeps it', t => {
  const f = fixture(t);
  write(join(f.run(), 'mnt', 'file'));
  const root = join(f.scratch, 'verify-julia');
  const refused = (point: string, path: string) => {
    const result = f.clean({ ...f.config, mounts: () => ['/', point] });
    assert.equal(existsSync(path), true, point);
    assert.ok(about(result.refused, path).some(line => line.includes('mounted')), point);
  };
  for (const point of [join(f.run(), 'mnt'), f.run(), f.runs, root]) refused(point, f.run());
  const tree = f.finished('work');
  refused(f.worktreeHome, tree);
});

test('another device anywhere from the cleanup root down keeps a folder', t => {
  const f = fixture(t);
  write(join(f.run(), 'mnt', 'file'));
  for (const odd of [join(f.run(), 'mnt'), f.runs]) {
    const result = f.clean({
      ...f.config,
      lstat: path => {
        const info = lstatSync(path);
        if (String(path) === odd) info.dev += 1;
        return info as Stats;
      },
    });
    assert.equal(existsSync(f.run()), true, odd);
    assert.equal(about(result.refused, `${f.run()}: not removed`).length, 1, odd);
  }
});

test('a name that is not UTF-8 is skipped and reported', t => {
  const f = fixture(t);
  mkdirSync(f.run(), { recursive: true });
  const raw = Buffer.concat([Buffer.from(`${f.run()}/raw-`), Buffer.from([0x80])]);
  writeFileSync(raw, 'x');
  const top = Buffer.concat([Buffer.from(`${f.scratch}/raw-`), Buffer.from([0x80])]);
  mkdirSync(top);
  const result = f.clean();
  assert.equal(existsSync(raw), true);
  assert.equal(existsSync(top), true);
  assert.equal(about(result.refused, 'valid UTF-8').length, 2);
});

test('a change after listing stops a removal', t => {
  const f = fixture(t);
  write(join(f.run(), 'file'));
  const [committed, asked] = [f.finished('committed'), f.review('asked')];
  f.idle();
  const planned = plan(f.config);
  assert.equal(planned.targets.length, 3);
  write(join(f.run(), 'file'), 'new');
  git(committed, 'commit', '-q', '--allow-empty', '-m', 'later');
  f.onMain.clear();
  const result = apply(f.config, planned);
  for (const path of [f.run(), committed, asked]) assert.equal(existsSync(path), true, path);
  assert.equal(result.refused.filter(line => /not removed|could not remove/.test(line)).length, 3);
});

test('a fetched commit that GitHub has lets the worktree go', t => {
  const f = fixture(t);
  const path = f.finished('work');
  write(join(adminDir(path), 'FETCH_HEAD'), `${head(f.main)}\t\tbranch 'main' of origin\n`);
  f.clean();
  assert.equal(existsSync(path), false);
});

/** Plans, then removes while `meanwhile` happens during the first question asked of GitHub. */
function during(f: Fixture, meanwhile: () => void, config: Config = f.config) {
  f.idle();
  const planned = plan(config);
  let happened = false;
  return apply({ ...config, ask: question => {
    if (!happened) {
      happened = true;
      meanwhile();
    }
    return config.ask(question);
  } }, planned);
}

test('a commit made while GitHub is being asked keeps the worktree', t => {
  const f = fixture(t);
  const path = f.review();
  const result = during(f, () => git(path, 'commit', '-q', '--allow-empty', '-m', 'late'));
  assert.equal(existsSync(path), true);
  assert.equal(about(result.refused, `${path}: not removed`).length, 1);
});

test('a change backdated while GitHub is being asked still keeps the worktree', t => {
  const f = fixture(t);
  const path = f.review();
  const result = during(f, () => {
    write(join(path, 'node_modules', 'late'));
    age(path);
  });
  assert.equal(existsSync(path), true);
  assert.match(about(result.refused, `${path}: not removed`)[0], /changed since it was listed/);
});

test('a process that arrives while GitHub is being asked keeps the worktree', t => {
  const f = fixture(t);
  const path = f.review();
  const config = table(f, []);
  const result = during(f, () => enter(config.proc, { pid: '9', cmdline: `tar\0${path}` }), config);
  assert.equal(existsSync(path), true);
  assert.match(about(result.refused, `${path}: not removed`)[0], /process is using it/);
});

test('a mount anywhere above a folder, or a mount table that cannot be read, keeps it', t => {
  const f = fixture(t);
  write(join(f.run(), 'file'));
  const tree = f.finished('work');
  const both = [f.run(), tree];
  const tables: [() => string[], RegExp, string[]][] = [
    [() => ['/', f.scratch], /something is mounted there/, [f.run()]],
    [() => ['/', join(f.base, 'home')], /something is mounted there/, [tree]],
    [() => ['/', f.base], /something is mounted there/, both],
    [() => ['/', dirname(f.base)], /something is mounted there/, both],
    [() => [], /mount table cannot be read/, both],
    [() => { throw new Error('EACCES'); }, /mount table cannot be read/, both],
  ];
  for (const [mounts, reason, paths] of tables) {
    // The one not named may go, so each table gets its own.
    if (!existsSync(f.run())) write(join(f.run(), 'file'));
    const result = f.clean({ ...f.config, mounts, pulls: () => (paths.includes(tree) ? f.pulls : []) });
    for (const path of paths) {
      assert.equal(existsSync(path), true, path);
      assert.match(about(result.refused, path)[0] ?? '', reason);
    }
  }
});

test('a run that run.json names as active is kept, however old', t => {
  const f = fixture(t);
  const [active, done] = [f.run('abc121'), f.run('abc122')];
  for (const path of [active, done]) write(join(path, 'launch.json'));
  write(join(f.runs, 'run.json'), JSON.stringify({ mode: 'remote', evidenceDir: active }));
  const result = f.clean();
  assert.deepEqual([active, done].map(path => existsSync(path)), [true, false]);
  assert.equal(about(result.refused, `${active}: not removed, run.json names it as an active run`).length, 1);
});

test('a run.json that cannot be read keeps every run', t => {
  const f = fixture(t);
  write(join(f.run(), 'launch.json'));
  write(join(f.runs, 'run.json'), '{');
  const result = f.clean();
  assert.equal(existsSync(f.run()), true);
  assert.equal(about(result.refused, 'run.json cannot be read').length, 1);
});

test('a run is as old as the newest file inside it', t => {
  const f = fixture(t);
  const deep = join(f.run(), 'next', 'a', 'b');
  write(deep);
  f.idle();
  age(deep, 1);
  assert.deepEqual(targets(f.config), []);
});

/** A folder a stopped test left in scratch, with folders nothing can list. */
function shutLeftover(f: Fixture, name: string, plant: (path: string) => void = () => {}) {
  const path = join(f.scratch, name);
  write(join(path, 'scratch', 'shut', 'deeper', 'file'));
  write(join(path, 'no-entry', 'file'));
  plant(path);
  age(path);
  chmodSync(join(path, 'no-entry'), 0o600);
  chmodSync(join(path, 'scratch', 'shut', 'deeper'), 0);
  chmodSync(join(path, 'scratch', 'shut'), 0o300);
  return path;
}

/** The config with scratch cleaned, logs and the store pointed at nothing of this server's. */
const withScratch = (f: Fixture): Config => ({
  ...f.config,
  leftoverRoots: [f.scratch],
  extras: {
    sharedTmp: [], logs: join(f.base, 'logs'), t3State: join(f.base, 'none'),
    store: { folders: [], lastPruned: () => Date.now(), pruned: () => {}, prune: () => {} },
  },
});

/** The config as the cleaner sees it `hours` after the folders in it were made. */
const later = (config: Config, hours: number): Config => ({
  ...config,
  lstat: path => {
    const info = lstatSync(path);
    info.birthtimeMs -= hours * 3_600_000;
    return info;
  },
});

test('what a stopped test left shut is removed without a person', { skip: process.getuid!() === 0 }, t => {
  const f = fixture(t);
  const paths = ['sealed-a1B2c3', 'cs-test-d4E5f6'].map(name => shutLeftover(f, name));
  const other = shutLeftover(f, 'sealed-by-hand');
  const config = later(withScratch(f), 2);
  const listed = plan(config);
  assert.deepEqual(listed.targets.map(target => target.path).sort(), [...paths].sort());
  assert.equal(lstatSync(join(paths[0], 'scratch', 'shut')).mode & 0o777, 0o300, 'listing changes nothing');
  const result = apply(config, listed);
  assert.deepEqual(paths.map(path => existsSync(path)), [false, false]);
  for (const path of paths) assert.deepEqual(about(result.refused, path), []);
  assert.equal(existsSync(other), true, 'another name is not a test leftover');
});

test('a test folder just made is left alone, however old its files look', { skip: process.getuid!() === 0 }, t => {
  const f = fixture(t);
  const path = shutLeftover(f, 'cs-test-g7H8i9');
  const config = withScratch(f);
  const result = apply(config, plan(config));
  assert.equal(existsSync(path), true);
  assert.deepEqual(about(result.refused, path), []);
});

const mode = (path: string) => lstatSync(path).mode & 0o777;
const notRoot = { skip: process.getuid!() === 0 };

/** Lists two hours on, then removes. `change` happens between the two. */
function removeLater(f: Fixture, change = () => {}) {
  const config = later(withScratch(f), 2);
  const listed = plan(config);
  change();
  return { listed, result: apply(config, listed) };
}

test('a recent file inside an old shut folder blocks removal, and the folder is shut again', notRoot, t => {
  const f = fixture(t);
  const path = shutLeftover(f, 'sealed-j1K2l3', made => write(join(made, 'scratch', 'shut', 'old')));
  const shut = join(path, 'scratch', 'shut');
  // Written just now into a file whose folder's own dates are old.
  chmodSync(shut, 0o700);
  writeFileSync(join(shut, 'old'), 'written now');
  chmodSync(shut, 0o300);
  const config: Config = { ...withScratch(f), lstat: pathname => Object.assign(lstatSync(pathname), { birthtimeMs: 0 }) };
  const listed = plan(config);
  assert.deepEqual(listed.targets.map(target => target.path), [path], 'the file cannot be seen while its folder is shut');
  const result = apply(config, listed);
  assert.equal(existsSync(path), true);
  assert.equal(about(result.refused, 'changed within the hour').length, 1);
  assert.equal(mode(shut), 0o300);
  assert.equal(mode(join(path, 'no-entry')), 0o600);
});

test('a folder whose test run is alive stays, and goes once that run has ended', notRoot, t => {
  const f = fixture(t);
  const path = shutLeftover(f, 'backup-unit-m4N5o6', made => write(join(made, TEST_OWNER), String(process.pid)));
  const alive = removeLater(f);
  assert.equal(existsSync(path), true);
  assert.equal(about(alive.listed.refused, 'the test run that made it is running').length, 1);
  assert.deepEqual(about(alive.result.needsHuman, path), []);
  writeFileSync(join(path, TEST_OWNER), '999999999');
  age(join(path, TEST_OWNER));
  removeLater(f);
  assert.equal(existsSync(path), false);
});

for (const [what, plant] of [
  ['a worktree of another repository', (f: Fixture, path: string) => git(f.main, 'worktree', 'add', '-q', '--detach', join(path, 'tree'))],
  ['a repository', (f: Fixture, path: string) => git(f.base, 'init', '-q', join(path, 'repo'))],
  ['a bare repository', (f: Fixture, path: string) => git(f.base, 'init', '-q', '--bare', join(path, 'bare'))],
] as const) {
  test(`a test leftover holding ${what} stays, in sight or in a shut folder`, notRoot, t => {
    const f = fixture(t);
    const seen = shutLeftover(f, 'sealed-p7Q8r9', made => plant(f, made));
    const hidden = shutLeftover(f, 'sealed-s1T2u3', made => plant(f, join(made, 'scratch', 'shut', 'in')));
    const shut = join(hidden, 'scratch', 'shut');
    // The list of worktrees must not be what saves it.
    const config = later({ ...withScratch(f), repo: f.origin }, 2);
    const listed = plan(config);
    assert.deepEqual(listed.targets.map(target => target.path), [hidden]);
    assert.equal(about(listed.refused, `${seen}: kept, it holds a git`).length, 1);
    const result = apply(config, listed);
    assert.equal(about(result.refused, `${hidden}: not removed, it holds`).length, 1);
    assert.deepEqual([existsSync(seen), existsSync(hidden), mode(shut)], [true, true, 0o300]);
  });
}

test('another user\'s file in a shut folder keeps the folder, with its permissions as they were', notRoot, t => {
  const f = fixture(t);
  const path = shutLeftover(f, 'sealed-v4W5x6');
  const theirs = join(path, 'scratch', 'shut', 'deeper', 'file');
  const base = later(withScratch(f), 2);
  const config: Config = { ...base, lstat: pathname => {
    const info = base.lstat!(pathname);
    if (String(pathname) === theirs) info.uid += 1;
    return info;
  } };
  const listed = plan(config);
  assert.deepEqual(listed.targets.map(target => target.path), [path]);
  const result = apply(config, listed);
  assert.equal(about(result.refused, 'a file of another user').length, 1);
  assert.equal(existsSync(path), true);
  assert.equal(mode(join(path, 'scratch', 'shut')), 0o300);
  assert.equal(mode(join(path, 'no-entry')), 0o600);
});

test('a link out of a test leftover leaves its target as it was', notRoot, t => {
  const f = fixture(t);
  const outside = join(f.base, 'outside');
  write(join(outside, 'precious'), 'kept');
  chmodSync(outside, 0o500);
  const path = shutLeftover(f, 'sealed-y7Z8a9', made => symlinkSync(outside, join(made, 'way-out')));
  removeLater(f);
  assert.equal(existsSync(path), false);
  assert.deepEqual([readFileSync(join(outside, 'precious'), 'utf8'), mode(outside)], ['kept', 0o500]);
  // Opened here: the fixture's own cleanup runs before any hook added after it.
  chmodSync(outside, 0o700);
});

test('outside the standard scratch folders a test leftover needs the marker', notRoot, t => {
  const f = fixture(t);
  const path = shutLeftover(f, 'sealed-b1C2d3');
  const config = later({ ...withScratch(f), leftoverRoots: [join(f.base, 'standard')] }, 100);
  const result = apply(config, plan(config));
  assert.equal(existsSync(path), true);
  assert.equal(about(result.removed.map(target => target.path), path).length, 0);
});

test('a half-deleted folder is reported where it is, then and on the next run', { skip: process.getuid!() === 0 }, t => {
  const f = fixture(t);
  write(join(f.run(), 'stuck', 'file'));
  chmodSync(join(f.run(), 'stuck'), 0o500);
  const left = () => readdirSync(f.runs).filter(name => name.startsWith('.clean-server-quarantine-'));
  try {
    const result = f.clean();
    const aside = join(f.runs, left()[0]);
    assert.equal(about(result.refused, `${f.run()}: not removed`).filter(line => line.includes(aside)).length, 1);
    assert.equal(about(plan(f.config).refused, aside).length, 1);
  } finally {
    for (const name of left()) chmodSync(join(f.runs, name, 'stuck'), 0o700);
  }
});

const HOUR = 3_600_000;
const session = `0::/user.slice/user-${me}.slice/session-1.scope`;
/** A root daemon left in one of our sessions, unreadable, started an hour before the folders were made. */
const leftover = (change: Partial<Entry> = {}): Entry => ({
  pid: '7', uid: 0, sealed: true, cgroup: session, comm: 'dbus-daemon',
  cmdline: '/usr/bin/dbus-daemon\0--session', started: Date.now() - HOUR, ...change,
});
const keyring = { comm: 'gnome-keyring-d', cmdline: '/usr/bin/gnome-keyring-daemon\0--start' };

for (const [what, change] of [['dbus-daemon', {}], ['gnome-keyring-daemon (its name cut short by the kernel)', keyring]] as const) {
  test(`a root ${what} older than a worktree does not keep it, but still keeps a run folder`, { skip: me === 0 }, t => {
    const { left } = unused(t, () => [leftover(change)]);
    assert.deepEqual(left, [false, true]);
  });
}

const notLeftover: [string, () => Partial<Entry>][] = [
  ['with another name', () => ({ comm: 'bash', cmdline: 'bash' })],
  ['whose name only contains a listed one', () => ({ comm: 'dbus-daemon-evi', cmdline: '/usr/bin/dbus-daemon-evil' })],
  ['with the cut name of another program', () => ({ comm: 'gnome-keyring-d', cmdline: '/usr/bin/gnome-keyring-diff' })],
  ['not owned by root', () => ({ uid: other, gids: [SHARED] })],
  ['of ours', () => ({ uid: me })],
  ['started after the worktree was made', () => ({ started: Date.now() + HOUR })],
  ['with no start time', () => ({ started: undefined })],
];

for (const [what, change] of notLeftover) {
  test(`a daemon ${what} keeps everything`, { skip: me === 0 }, t => {
    const { left } = unused(t, () => [leftover(change())]);
    assert.deepEqual(left, [true, true]);
  });
}

test('every process that blocks is named, with its user, name and why', { skip: me === 0 }, async t => {
  const f = fixture(t);
  const tree = f.finished('work');
  const run = f.run();
  write(join(run, 'file'));
  const sealed = [11, 12, 13, 14, 15, 16].map(n => ({ pid: String(n), uid: 0, sealed: true, cgroup: session }));
  const config = table(f, [...sealed, { pid: '21', cmdline: `tar\0${tree}` }, { pid: '22', cmdline: `tar\0${tree}` }, { pid: '23', cmdline: `tar\0${run}` }]);
  const lines = f.clean(config).refused;
  const line = about(lines, `${tree}: worktree`)[0];
  for (const { pid } of sealed) assert.ok(line.includes(`pid ${pid}, user 0, sh: cannot be read`), line);
  for (const pid of ['21', '22']) assert.ok(line.includes(`pid ${pid}, user ${me}, sh: its command line names it`), line);
  assert.equal(about(lines, `pid 23, user ${me}, sh: its command line names it`).length, 1);
});

/** The fixture with everything `--apply` cleans beyond runs and worktrees. */
function everything(t: TestContext) {
  const f = fixture(t);
  const logs = join(f.base, 'logs');
  mkdirSync(f.tmp, { recursive: true });
  const t3State = join(f.base, 't3.sqlite');
  const db = new DatabaseSync(t3State);
  db.exec('CREATE TABLE projection_projects (project_id TEXT, workspace_root TEXT); CREATE TABLE projection_threads (thread_id TEXT, project_id TEXT)');
  db.prepare("INSERT INTO projection_projects VALUES ('julia', ?), ('other', '/home/u/Moneypenny')").run(f.main);
  db.exec("INSERT INTO projection_threads VALUES ('ours', 'julia'), ('theirs', 'other')");
  db.close();
  const pruned: string[] = [];
  const config: Config = {
    ...f.config,
    extras: {
      sharedTmp: [], logs, t3State, session: 'this-session',
      store: { folders: [f.main], lastPruned: () => undefined, pruned: () => {}, prune: folder => { pruned.push(folder); } },
    },
  };
  /** A folder, marked as one Julia may throw away unless told otherwise. */
  const folder = (path: string, marked = true) => {
    write(join(path, 'file'));
    if (marked) markDisposable(path);
    return path;
  };
  const session = (name: string) => folder(join(f.sessions, encodePath(join(f.worktreeHome, 'gone')), name), false);
  return { ...f, logs, config, pruned, folder, session };
}

test('a clean removes what is finished with, and nothing open, unpushed, busy or current', async t => {
  const f = everything(t);
  const [done, open, ahead] = ['done', 'open', 'ahead'].map(name => {
    const tree = f.finished(name);
    write(join(tree, 'node_modules', 'x'));
    return tree;
  });
  f.pulls.push({ ...f.pulls[1], number: 9, state: 'OPEN' });
  git(ahead, 'commit', '-q', '--allow-empty', '-m', 'not pushed');
  const temp = f.folder(join(f.tmp, 'julia-old'));
  const busy = f.folder(join(f.tmp, 'julia-busy'));
  const scratch = f.folder(join(f.scratch, 'old'));
  const [old, current] = [f.session('old'), f.session('this-session')];
  const log = join(f.logs, 'events.ours.log');
  write(log);
  // With no environment: a session's name anywhere in it, a branch name included, keeps that session.
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'], { cwd: busy, env: {} as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(ready => child.stdout.once('data', ready));
  age(f.base, 200);
  const config = { ...f.config, pids: () => [String(child.pid)] };
  apply(config, plan(config));
  const gone = [join(done, 'node_modules'), temp, scratch, old, log];
  const stays = [join(open, 'node_modules'), join(ahead, 'node_modules'), busy, current];
  assert.deepEqual(gone.filter(path => existsSync(path)), []);
  assert.deepEqual(stays.filter(path => !existsSync(path)), []);
  assert.deepEqual(f.pruned, [f.main]);
});

/** `everything` with the fixture's scratch folder as a standard one, where no marker is needed. */
function left(t: TestContext) {
  const f = everything(t);
  return { ...f, config: { ...f.config, leftoverRoots: [f.scratch] } };
}

test('what an agent left goes after 3 days with no marker, and not before', t => {
  const f = left(t);
  const paths = [
    f.folder(join(f.tmp, 'julia-pr12-review.abc'), false), f.folder(join(f.tmp, 'jul501-review.abc'), false),
    f.folder(join(f.scratch, 'ai-read-test'), false), f.folder(join(f.worktreeHome, 't3-removed'), false),
  ];
  write(join(f.scratch, 'notes.txt'));
  paths.push(join(f.scratch, 'notes.txt'));
  age(f.base, 71);
  apply(f.config, plan(f.config));
  assert.deepEqual(paths.filter(path => !existsSync(path)), []);
  age(f.base, 73);
  const result = apply(f.config, plan(f.config));
  assert.deepEqual(paths.filter(path => existsSync(path)), []);
  assert.deepEqual(result.needsHuman, []);
});

test('other names, other scratch folders and what a link points at stay', t => {
  const f = left(t);
  const backup = join(f.base, 'home', '.local', 'state', 'julia-backups', 'julia-2026-01-01.json');
  write(backup);
  const stays = ['playwright-artifacts-Aa1111', 'jul501-proof-results', 'juliet-review.a'].map(name => f.folder(join(f.tmp, name), false));
  const linked = join(f.tmp, 'julia-linked');
  symlinkSync(dirname(backup), linked);
  const holding = f.folder(join(f.tmp, 'julia-holding'), false);
  symlinkSync(dirname(backup), join(holding, 'link'));
  age(f.base, 200);
  apply(f.config, plan(f.config));
  assert.equal(existsSync(holding), false);
  assert.deepEqual([...stays, linked, backup].filter(path => !existsSync(path)), []);
  // A scratch folder that is not one of the standard two, as JULIA_SCRATCH_DIR names.
  const theirs = f.folder(join(f.scratch, 'someones'), false);
  age(f.base, 200);
  const elsewhere = { ...f.config, leftoverRoots: [] };
  apply(elsewhere, plan(elsewhere));
  assert.equal(existsSync(theirs), true);
});

test('in a temp folder only folders with those names go, never a loose file or a half removal', t => {
  const f = left(t);
  const shared = join(f.base, 'shared-tmp');
  const config: Config = { ...f.config, extras: { ...f.config.extras!, sharedTmp: [shared] } };
  const files = [join(f.tmp, 'julia-recipes.json'), join(f.tmp, 'jul501-review.abc-unit.log'), join(shared, 'julia-recipes.json')];
  files.forEach(path => write(path));
  const aside = f.folder(join(f.tmp, '.clean-server-quarantine-abc'), false);
  age(f.base, 200);
  const result = apply(config, plan(config));
  assert.deepEqual([...files, aside].filter(path => !existsSync(path)), []);
  assert.deepEqual(result.needsHuman, []);
});

test('the patches saved from removed worktrees are never swept', t => {
  const f = left(t);
  const patch = join(f.scratch, 'removed-worktree-patches', 't3-a.patch');
  write(patch);
  age(f.base, 500);
  apply(f.config, plan(f.config));
  assert.equal(existsSync(patch), true);
});

test('a folder just copied with the old times of its files is not old', t => {
  const f = left(t);
  const from = f.folder(join(f.base, 'from'), false);
  age(from, 200);
  const copies = [join(f.tmp, 'julia-copy'), join(f.scratch, 'copy'), join(f.worktreeHome, 'copy')];
  mkdirSync(f.tmp, { recursive: true });
  for (const copy of copies) execFileSync('cp', ['-a', from, copy]);
  // The folders' own times, as the cleaner reads them outside a test.
  const config = { ...f.config, born: undefined };
  apply(config, plan(config));
  assert.deepEqual(copies.filter(path => !existsSync(path)), []);
});

test('a julia-wt worktree in the home folder passes the same checks as any other', t => {
  const f = fixture(t);
  const home = join(f.base, 'home');
  const config = { ...f.config, home };
  const [clean, dirty] = [join(home, 'julia-wt-clean'), join(home, 'julia-wt-dirty')];
  for (const path of [clean, dirty]) git(f.main, 'worktree', 'add', '-q', '--detach', path, 'main');
  write(join(dirty, 'unsaved'));
  const result = f.clean(config);
  assert.deepEqual([clean, dirty].map(path => existsSync(path)), [false, true]);
  assert.match(about(result.refused, `${dirty}: worktree`)[0], /uncommitted changes/);
});

test('a checkout an agent left goes if its commits are kept elsewhere, and stays if not', t => {
  const f = left(t);
  const [pushed, unpushed] = [join(f.tmp, 'julia-pr1-review.a'), join(f.tmp, 'julia-pr2-review.b')];
  for (const path of [pushed, unpushed]) git(f.base, 'clone', '-q', f.main, path);
  write(join(pushed, 'mutant'));
  // A tag of the project that GitHub never had comes along with a clone, and stays with the project.
  git(f.main, 'tag', 'local-only', git(f.main, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'local').trim());
  git(pushed, 'fetch', '-q', '--tags');
  git(unpushed, 'commit', '-q', '--allow-empty', '-m', 'not pushed');
  // A commit that only a remote-tracking ref of the copy names, as after a fetch from elsewhere.
  const fetched = join(f.tmp, 'julia-pr4-review.d');
  git(f.base, 'clone', '-q', f.main, fetched);
  const elsewhere = git(fetched, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'fetched').trim();
  git(fetched, 'update-ref', 'refs/remotes/other/work', elsewhere);
  const worktree = join(f.tmp, 'julia-pr3-review.c');
  git(f.main, 'worktree', 'add', '-q', '--detach', worktree, 'main');
  const result = f.clean(f.config);
  assert.deepEqual([pushed, unpushed, fetched, worktree].map(path => existsSync(path)), [false, true, true, false]);
  assert.equal(about(result.refused, `${unpushed}: temp, it holds a git checkout with a commit only it has`).length, 1);
  assert.deepEqual(result.needsHuman, []);
});

test("another project's provider log is kept, and so is one whose thread cannot be told", t => {
  const f = everything(t);
  const paths = ['events.theirs.log', 'events.unknown.log', 'server.log'].map(name => join(f.logs, name));
  paths.forEach(path => write(path));
  age(f.base, 200);
  apply(f.config, plan(f.config));
  assert.deepEqual(paths.filter(path => !existsSync(path)), []);
});

test('after a merge only a clean that failed ends the command badly', () => {
  assert.equal(parseArgs(['--apply', '--after-merge']), 'after-merge');
  assert.deepEqual([0, 1, 2].map(exit => exitFor('after-merge', exit)), [0, 0, 2]);
});

/** A checkout as a builder leaves it: GitHub added a commit to its branch before the squash merge. */
function squashMerged(f: Fixture, name: string, mergedHoursAgo: number) {
  const path = f.finished(name);
  const pull = f.pulls.at(-1)!;
  pull.headRefOid = git(path, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'update branch').trim();
  pull.mergedAt = new Date(Date.now() - mergedHoursAgo * HOUR).toISOString();
  f.prHeads.add(pull.headRefOid);
  f.inPulls.add(head(path));
  return path;
}

const GENERATED = ['formal/.tools/tla2tools.jar', 'formal/recipes/states/x', 'next-env.d.ts'];

test('a checkout merged over an hour ago goes, with a behind branch, a linked node_modules and model checker output', t => {
  const f = fixture(t);
  const path = squashMerged(f, 'done', 2);
  for (const name of GENERATED) write(join(path, name));
  write(join(f.main, 'node_modules', 'kept'));
  symlinkSync(join(f.main, 'node_modules'), join(path, 'node_modules'));
  age(f.base, 2);
  const result = apply(f.config, plan(f.config));
  assert.equal(existsSync(path), false, result.refused.join('\n'));
  assert.equal(existsSync(join(f.main, 'node_modules', 'kept')), true, 'what the link pointed at stays');
});

test('a checkout changed a moment ago names the reason that applies, not only its age', async t => {
  const f = fixture(t);
  const open = f.finished('open');
  f.pulls.at(-1)!.state = 'OPEN';
  const unmerged = squashMerged(f, 'unmerged', 2);
  git(unmerged, 'commit', '-q', '--allow-empty', '-m', 'after the merge');
  const edited = squashMerged(f, 'edited', 2);
  write(join(edited, 'other', 'tracked'), 'changed');
  const busy = squashMerged(f, 'busy', 2);
  const early = squashMerged(f, 'early', 0.5);
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'], { cwd: busy, env: {} as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(ready => child.stdout.once('data', ready));
  age(f.base, 2);
  const config = { ...f.config, pids: () => [String(child.pid)] };
  const result = apply(config, plan(config));
  const expected: [string, RegExp][] = [
    [open, /PR #1 is open/], [unmerged, /commits that merged PR #2 does not/], [edited, /uncommitted changes/],
    [busy, /a process is using it/], [early, /merged less than an hour ago/],
  ];
  for (const [path, reason] of expected) {
    assert.equal(existsSync(path), true, path);
    assert.match(about(result.refused, `${path}: worktree`)[0] ?? '', reason);
  }
});

/** A process as `/proc` shows it, without starting one. */
function fakeProcess(f: Fixture, pid: string, comm: string, cwd: string, args: string[] = []) {
  const dir = join(f.base, 'proc', pid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'comm'), `${comm}\n`);
  writeFileSync(join(dir, 'cmdline'), args.join('\0'));
  writeFileSync(join(dir, 'environ'), '');
  writeFileSync(join(dir, 'maps'), '');
  symlinkSync(cwd, join(dir, 'cwd'));
}

const NAMED = '11111111-2222-4333-8444-555555555555';

/** Old sessions of the main checkout, cleaned from the main checkout while `processes` run. */
function mainSessions(t: TestContext, processes: (f: Fixture) => void) {
  const f = everything(t);
  const session = (name: string) => f.folder(join(f.sessions, encodePath(f.main), name), false);
  const paths = { left: session('left-session'), named: session(NAMED), current: session('this-session') };
  processes(f);
  const pids = existsSync(join(f.base, 'proc')) ? readdirSync(join(f.base, 'proc')) : [];
  age(f.base, 30);
  const config = { ...f.config, proc: join(f.base, 'proc'), pids: () => pids };
  const result = apply(config, plan(config));
  const gone = Object.entries(paths).filter(([, path]) => !existsSync(path)).map(([name]) => name);
  return { gone, result, paths };
}

test('a service working in the main checkout keeps no old session, and only the current one stays', t => {
  const { gone } = mainSessions(t, f => fakeProcess(f, '5', 'MainThread', f.main, ['node', 'scripts/keep-sync.ts']));
  assert.deepEqual(gone, ['left', 'named']);
});

test('a Claude session keeps the folder it names, and no other', t => {
  const { gone, result, paths } = mainSessions(t, f => fakeProcess(f, '5', 'claude', f.main, ['claude', `--resume=${NAMED}`]));
  assert.deepEqual(gone, ['left']);
  assert.match(about(result.refused, paths.named)[0], /names its session \(pid 5/);
});

test('a Claude session that does not say which folder is its keeps them all', t => {
  const { gone, result, paths } = mainSessions(t, f => fakeProcess(f, '5', 'claude', f.main, ['claude']));
  assert.deepEqual(gone, []);
  assert.match(about(result.refused, paths.left)[0], /does not say which folder is its \(pid 5/);
});

test("a look at a finished checkout, as `git status` takes, does not start its hour again", t => {
  const f = fixture(t);
  const path = squashMerged(f, 'looked-at', 2);
  age(f.base, 2);
  const record = adminDir(path);
  write(join(record, 'index.lock'));
  rmSync(join(record, 'index.lock'));
  lutimesSync(join(record, 'index'), new Date(), new Date());
  assert.deepEqual(targets(f.config), [path]);
});


for (const [how, args] of [
  ['by name', ['claude', '--resume', 'Thursday review']],
  ['by the id it forked from', ['claude', `--resume=${NAMED}`, '--fork-session']],
] as const) {
  test(`a Claude session resumed ${how} does not say which folder is its, so all stay`, t => {
    const { gone } = mainSessions(t, f => fakeProcess(f, '5', 'claude', f.main, [...args]));
    assert.deepEqual(gone, []);
  });
}

test('a detached checkout at the head of an open pull request is kept', t => {
  const f = fixture(t);
  const path = f.review('open-review');
  f.pulls.push({ number: 7, headRefName: 'work', headRefOid: head(path), state: 'OPEN', isCrossRepository: false });
  kept(f, path, /PR #7 is open/);
});

for (const [row, mark] of [['for merge', ''], ['not for merge', 'not-for-merge']] as const) {
  test(`a fetch from origin ${row} that only FETCH_HEAD records, of a commit GitHub does not show, keeps the checkout`, t => {
    const f = fixture(t);
    const path = squashMerged(f, 'fetched', 2);
    const gone = git(path, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'since rewritten').trim();
    write(join(adminDir(path), 'FETCH_HEAD'), `${gone}\t${mark}\tbranch 'x' of ${f.origin.replace(/\.git$/, '')}\n`);
    kept(f, path, /FETCH_HEAD names a commit GitHub does not show/);
  });
}

test('a model-checker trace keeps a finished checkout, since an edit to it cannot be told from TLC output', t => {
  const f = fixture(t);
  const path = squashMerged(f, 'traced', 2);
  const trace = join(path, 'formal', 'recipes', 'Recipes_TTrace_1798596895.tla');
  write(trace, 'reduced by hand');
  kept(f, path, /ignored files would be lost: formal\/recipes\/Recipes_TTrace_1798596895\.tla/);
});

test('a comparison GitHub does not answer is something the clean could not read, not only a kept checkout', t => {
  const f = fixture(t);
  const path = squashMerged(f, 'unanswered', 2);
  const config = { ...f.config, ask: (question: string) => {
    if (question.includes('/compare/')) throw new Error('HTTP 502');
    return f.config.ask(question);
  } };
  const result = f.clean(config);
  assert.equal(existsSync(path), true);
  assert.match(result.unreadable.join(), /GitHub did not answer .*compare.*HTTP 502/);
});
