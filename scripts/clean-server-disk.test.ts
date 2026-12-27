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

import { encodePath, sessionPrefixes } from './clean-server-plan.ts';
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
  const config: Config = { repo: main, worktreeHome, tmp, sessions, sessionPrefixes: sessionPrefixes(join(base, 'home'), scratch), scratch };
  const temp = (suffix = 'Aa1111') => join(tmp, `firebase-session-${suffix}`);
  const run = (suffix = 'abc123') => join(runs, `2026-12-01T00-00-00-000Z-${suffix}`);
  const idle = () => age(base);
  const clean = (next: Config = config) => {
    idle();
    return apply(next, plan(next));
  };
  return { base, main, worktreeHome, tmp, sessions, scratch, runs, config, temp, run, idle, clean };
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
  apply(f.config, plan(f.config));
  for (const path of [young, ...others]) assert.equal(existsSync(path), true, path);
});

test('worktrees, sessions and scratch folders are only reported, with size and age', t => {
  const f = fixture(t);
  const tree = join(f.worktreeHome, 't3-done');
  git(f.main, 'worktree', 'add', '-q', '--detach', tree);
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

test('a folder a process is in, has open, or has only mapped is not removed', async t => {
  const f = fixture(t);
  const [inside, opened, mapped] = [f.temp('Cwd111'), f.temp('Open11'), f.temp('Maps11')];
  for (const path of [inside, opened, mapped]) write(join(path, 'data'), 'x'.repeat(8192));
  f.idle();
  await running(t, 'sh', ['-c', 'echo ready; exec sleep 60'], { cwd: inside });
  await running(t, 'sh', ['-c', 'exec 3<"$1"; echo ready; exec sleep 60', 'sh', join(opened, 'data')]);
  // Maps the file, then closes every descriptor on it, so only /proc/<pid>/maps shows it.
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
  ].join('\n'), join(mapped, 'data')]);
  const held = readdirSync(`/proc/${child.pid}/fd`).map(fd => readlinkSync(`/proc/${child.pid}/fd/${fd}`));
  assert.deepEqual(held.filter(path => path.startsWith(mapped)), [], 'no descriptor, only the mapping');
  apply(f.config, plan(f.config));
  assert.deepEqual([inside, opened, mapped].map(path => existsSync(path)), [true, true, true]);
});

/** Every path under `folder` with its time of last change. */
function snapshot(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort()
    .map(name => `${name} ${lstatSync(join(folder, name)).mtimeMs}`);
}

test('listing writes nothing: refs, worktrees and files are as they were', t => {
  const f = fixture(t);
  const origin = join(f.base, 'origin.git');
  git(f.base, 'init', '-q', '--bare', origin);
  git(f.main, 'remote', 'add', 'origin', origin);
  git(f.main, 'push', '-q', 'origin', 'main', 'main:gone');
  git(origin, 'update-ref', '-d', 'refs/heads/gone');
  git(f.main, 'worktree', 'add', '-q', '--detach', join(f.worktreeHome, 't3-a'));
  write(join(f.temp(), 'file'));
  f.idle();
  const refs = () => git(f.main, 'for-each-ref', '--format=%(refname) %(objectname)');
  const before = { refs: refs(), files: snapshot(f.base) };
  assert.match(before.refs, /refs\/remotes\/origin\/gone/);
  assert.equal(targets(f.config).length, 1);
  assert.deepEqual({ refs: refs(), files: snapshot(f.base) }, before);
});
