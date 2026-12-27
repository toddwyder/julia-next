// `pnpm clean-server` removes what builder agents leave behind on the shared server.
//
//   pnpm clean-server            list what would be removed and how much space that frees
//   pnpm clean-server --apply    remove it
//   pnpm clean-server --check    only say whether the disk is too full
//
// It touches: worktrees of this repo whose work is all on GitHub, /tmp/julia-* and session
// directories of folders that are gone, old verify-julia runs, old T3 logs and unused packages in
// the pnpm store. It ends 1 when something needs a person (or, with --check, when the disk is too
// full) and 2 when it could not read what it needed.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, statfsSync, statSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';

import {
  disk, gb, IDLE, isLogFile, judgeWorktree, openPull, parseArgs, parseWorktrees, refusal, sessionFolder,
  type Mode, type Pull, type Worktree,
} from './clean-server-plan.ts';
import { scratchDir } from './scratch-dir.mjs';

const LOGS = join(homedir(), '.t3', 'userdata', 'logs');
const SESSIONS = `/tmp/claude-${process.getuid!()}`;
const VERIFY_RUNS = join(scratchDir, 'verify-julia');
/** Where worktrees of this repo are made. One found anywhere else is left for a person. */
const WORKTREE_ROOTS = [join(homedir(), '.t3', 'worktrees', 'julia-next'), scratchDir, '/tmp'];

type Target = { kind: string; path: string; root: string; bytes: number; why: string };

const targets: Target[] = [];
const needsHuman: string[] = [];
const kept: string[] = [];
const unreadable: string[] = [];

const message = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));

function run(command: string, args: string[], cwd = process.cwd()): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}
/** `--no-optional-locks`: looking at a worktree must not make it look recently used. */
const git = (cwd: string, ...args: string[]) => run('git', ['--no-optional-locks', ...args], cwd);
function succeeds(cwd: string, ...args: string[]): boolean {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
}

function stat(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function list(path: string): string[] {
  try {
    return readdirSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable.push(`${path}: ${message(error)}`);
    return [];
  }
}

/** Every open file and working directory of the processes this user can see. */
function openPaths(): string[] {
  const paths: string[] = [];
  const link = (path: string) => {
    try {
      paths.push(readlinkSync(path));
    } catch { /* the process ended, or belongs to someone else */ }
  };
  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    link(`/proc/${pid}/cwd`);
    try {
      for (const fd of readdirSync(`/proc/${pid}/fd`)) link(`/proc/${pid}/fd/${fd}`);
    } catch { /* as above */ }
  }
  return paths;
}
const open = openPaths();
const inUse = (path: string) => open.some(used => used === path || used.startsWith(path + sep));

/**
 * The size removal would free, the last change, and whether there is a git checkout inside.
 * A file hard-linked from elsewhere (as pnpm installs are) frees nothing. Changes under
 * installed packages, build output and git's own files do not count as somebody working.
 */
function measure(path: string): { bytes: number; newest: number; hasGit: boolean } {
  const links = new Map<string, { seen: number; of: number; bytes: number }>();
  let bytes = 0;
  let newest = 0;
  let hasGit = false;
  const walk = (entry: string, counts: boolean) => {
    const info = stat(entry);
    if (!info) return;
    if (counts) newest = Math.max(newest, info.mtimeMs);
    if (!info.isDirectory()) {
      const key = `${info.dev}:${info.ino}`;
      const file = links.get(key) ?? { seen: 0, of: info.nlink, bytes: info.blocks * 512 };
      file.seen += 1;
      links.set(key, file);
      return;
    }
    bytes += info.blocks * 512;
    for (const name of list(entry)) {
      if (name === '.git') hasGit = true;
      walk(join(entry, name), counts && !['node_modules', '.next', '.git'].includes(name));
    }
  };
  walk(path, true);
  for (const file of links.values()) if (file.seen >= file.of) bytes += file.bytes;
  return { bytes, newest, hasGit };
}

function refused(path: string, root: string): string | null {
  try {
    return refusal(path, realpathSync(path), root, realpathSync(root));
  } catch (error) {
    return message(error);
  }
}

let worktreePaths: string[] = [];

function add(target: Target) {
  const why = refused(target.path, target.root)
    ?? (target.kind !== 'worktree' && worktreePaths.some(tree => tree === target.path || tree.startsWith(target.path + sep)) ? 'holds a git worktree' : null);
  if (why) needsHuman.push(`${target.path}: not removed, ${why}`);
  else targets.push(target);
}

/** Ignored files are deleted along with a worktree, so credentials that exist only there stay. */
function ownSecrets(tree: string, main: string): string[] {
  const ignored = git(tree, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z').split('\0').filter(Boolean);
  const read = (path: string) => {
    try {
      return readFileSync(path);
    } catch {
      return null;
    }
  };
  return ignored.filter(file => {
    if (file.includes('node_modules/') || !/^\.(env|firebase-|proof)/.test(basename(file))) return false;
    const here = read(join(tree, file));
    const there = read(join(main, file));
    return !here || !there || !here.equals(there);
  });
}

function inspect(tree: Worktree, main: string, pulls: Pull[]) {
  const label = `${tree.path} (${tree.branch ?? 'detached'})`;
  const gitDir = git(tree.path, 'rev-parse', '--absolute-git-dir').trim();
  const size = measure(tree.path);
  // Git's own records change on a checkout or commit that touches no file in the tree.
  const newest = Math.max(size.newest, ...['HEAD', 'index', 'logs/HEAD'].map(name => stat(join(gitDir, name))?.mtimeMs ?? 0));
  const onGitHub = git(tree.path, 'for-each-ref', '--count=1', '--contains', tree.head, 'refs/remotes/origin/').trim() !== ''
    || pulls.some(pull => pull.state !== 'OPEN' && (pull.headRefOid === tree.head || succeeds(tree.path, 'merge-base', '--is-ancestor', tree.head, pull.headRefOid)));
  const verdict = judgeWorktree({
    main: tree.path === main,
    locked: tree.locked,
    name: basename(tree.path),
    branch: tree.branch,
    openPull: openPull(tree, pulls)?.number,
    inUse: inUse(tree.path),
    idleMs: Date.now() - newest,
    changes: git(tree.path, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).length,
    midOperation: ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply'].some(name => stat(join(gitDir, name))),
    onGitHub,
    secrets: ownSecrets(tree.path, main),
  });
  if (verdict.action === 'human') needsHuman.push(`${label}: ${verdict.reason}`);
  else if (verdict.action === 'keep') kept.push(`${label}: ${verdict.reason}`);
  else {
    const root = WORKTREE_ROOTS.find(candidate => tree.path.startsWith(candidate + sep));
    if (!root) needsHuman.push(`${label}: not removed, it is not where worktrees are made`);
    else add({ kind: 'worktree', path: tree.path, root, bytes: size.bytes, why: verdict.reason });
  }
}

function worktrees() {
  try {
    const trees = parseWorktrees(git(process.cwd(), 'worktree', 'list', '--porcelain'));
    worktreePaths = trees.slice(1).map(tree => tree.path);
    // Without a fresh, pruned fetch a deleted branch would still count as being on GitHub.
    git(process.cwd(), 'fetch', '--prune', '--quiet', 'origin');
    const pulls: Pull[] = JSON.parse(run('gh', ['pr', 'list', '--state', 'all', '--limit', '10000', '--json', 'number,headRefName,headRefOid,state,isCrossRepository']));
    for (const tree of trees.slice(1).filter(tree => !tree.prunable)) {
      try {
        inspect(tree, trees[0].path, pulls);
      } catch (error) {
        unreadable.push(`${tree.path}: ${message(error)}`);
      }
    }
  } catch (error) {
    unreadable.push(`worktrees: ${message(error)}`);
  }
}

/** Adds each child of `root` that `wanted` accepts and that nothing has touched for `idle`. */
function stale(kind: string, root: string, idle: number, why: string, wanted: (name: string, info: Stats) => boolean) {
  for (const name of list(root)) {
    const path = join(root, name);
    const info = stat(path);
    if (!info || info.uid !== process.getuid!() || !wanted(name, info)) continue;
    const size = measure(path);
    if (Date.now() - size.newest < idle || inUse(path)) continue;
    if (kind === 'temp checkout' && size.hasGit) needsHuman.push(`${path}: holds a git checkout, check it for unpushed work`);
    else add({ kind, path, root, bytes: size.bytes, why });
  }
}

const subfolders = (path: string): string[] | null => {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(entry => entry.isDirectory() || (entry.isSymbolicLink() && isFolder(join(path, entry.name))))
      .map(entry => entry.name);
  } catch {
    return null;
  }
};
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function collect() {
  worktrees();
  stale('temp checkout', '/tmp', IDLE.temp, 'untouched for 24 hours', (name, info) => name.startsWith('julia-') && info.isDirectory() && !worktreePaths.includes(join('/tmp', name)));
  stale('session folder', SESSIONS, IDLE.session, 'its folder is gone', (name, info) => info.isDirectory() && sessionFolder(name, subfolders) === 'gone');
  for (const checkout of list(VERIFY_RUNS)) {
    const root = join(VERIFY_RUNS, checkout);
    if (stat(root)?.isDirectory()) stale('test output', root, IDLE.verifyRun, 'older than 2 days', (_, info) => info.isDirectory());
  }
  for (const folder of [LOGS, join(LOGS, 'provider'), join(LOGS, 'terminals')]) {
    stale('T3 log', folder, IDLE.log, 'older than 14 days', (name, info) => info.isFile() && isLogFile(name));
  }
}

/** Store files that no install links to any more: what `pnpm store prune` can free now. */
function prunableStore(): number {
  try {
    const walk = (path: string): number => {
      const info = stat(path);
      if (!info) return 0;
      if (info.isDirectory()) return list(path).reduce((sum, name) => sum + walk(join(path, name)), 0);
      return info.nlink === 1 ? info.blocks * 512 : 0;
    };
    return walk(join(run('pnpm', ['store', 'path']).trim(), 'files'));
  } catch (error) {
    unreadable.push(`pnpm store: ${message(error)}`);
    return 0;
  }
}

function report(storeBytes: number, mode: Mode) {
  console.log(mode === 'apply' ? 'Removing:' : 'Would remove:');
  for (const target of targets) console.log(`  ${gb(target.bytes)}  ${target.kind}: ${target.path} (${target.why})`);
  console.log(`  ${gb(storeBytes)}  pnpm store: packages no install uses (more may follow once worktrees are gone)`);
  const total = targets.reduce((sum, target) => sum + target.bytes, storeBytes);
  console.log(`Total: ${targets.length} item(s) and the pnpm store, about ${gb(total)}`);
  if (kept.length) console.log(`\nKept:\n${kept.map(line => `  ${line}`).join('\n')}`);
}

function remove(main: string) {
  for (const target of targets) {
    try {
      // Checked again: time has passed since it was listed.
      const why = refused(target.path, target.root);
      if (why) throw new Error(why);
      // Without --force, git refuses a worktree that has changed since.
      if (target.kind === 'worktree') git(main, 'worktree', 'remove', '--', target.path);
      else rmSync(target.path, { recursive: true });
    } catch (error) {
      needsHuman.push(`${target.path}: could not remove, ${message(error)}`);
    }
  }
  for (const checkout of list(VERIFY_RUNS)) {
    try {
      rmdirSync(join(VERIFY_RUNS, checkout));
    } catch { /* it still has runs in it */ }
  }
  try {
    console.log(`\n${run('pnpm', ['store', 'prune']).trim()}`);
  } catch (error) {
    needsHuman.push(`pnpm store prune failed: ${message(error)}`);
  }
}

function diskNow() {
  const fs = statfsSync('/');
  return disk({ used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize });
}

function main(mode: Mode): number {
  const before = diskNow();
  if (mode === 'check') {
    console.log(before.warning ?? before.summary);
    return before.warning ? 1 : 0;
  }
  collect();
  report(prunableStore(), mode);
  if (mode === 'apply') remove(parseWorktrees(git(process.cwd(), 'worktree', 'list', '--porcelain'))[0].path);
  if (needsHuman.length) console.log(`\nNeeds a human:\n${needsHuman.map(line => `  ${line}`).join('\n')}`);
  if (unreadable.length) console.log(`\nCould not read:\n${unreadable.map(line => `  ${line}`).join('\n')}`);
  console.log(mode === 'apply' ? `\nBefore: ${before.summary}\nAfter:  ${diskNow().summary}` : `\n${before.summary}. Nothing was removed; run with --apply to remove.`);
  return unreadable.length ? 2 : needsHuman.length ? 1 : 0;
}

try {
  process.exitCode = main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(message(error));
  process.exitCode = 2;
}
