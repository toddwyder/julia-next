// The disk side of `pnpm clean-server`. Folders and the pull request list are passed in.
//
// A removal happens only after the whole case for it has been checked again, immediately before.
// Anything unexpected keeps the thing and says so.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync, realpathSync, rmdirSync, rmSync, statSync, type Stats } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

import {
  IDLE, isJuliaSession, judgeWorktree, openPull, parseWorktrees, rebuildable, refusal, sessionFolder,
  type Pull, type Verdict, type Worktree,
} from './clean-server-plan.ts';

export type Config = {
  repo: string;
  /** The addresses `origin` may have. Any other and no worktree is removed. */
  origin: string[] | string;
  worktreeRoots: string[];
  tmp: string;
  sessions: string;
  sessionPrefixes: string[];
  scratch: string;
  pulls: () => Pull[];
};

export type Target = {
  kind: 'worktree' | 'temp checkout' | 'session folder' | 'test output';
  path: string;
  root: string;
  bytes: number;
  why: string;
  head?: string;
  branch?: string;
};

export type Plan = { targets: Target[]; needsHuman: string[]; kept: string[]; unreadable: string[] };

const message = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * `--no-optional-locks`: looking at a worktree must not make it look recently used. `GIT_*`
 * variables are dropped, since they can point git at another repository.
 */
function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))) as NodeJS.ProcessEnv;
  return execFileSync('git', ['--no-optional-locks', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

const stat = (path: string): Stats | null => lstatSync(path, { throwIfNoEntry: false }) ?? null;

/** Null for a folder that is not there. A folder reached through a symlink is refused. */
function rootProblem(root: string): string | null {
  if (!stat(root)) return null;
  return realpathSync(root) === root && stat(root)!.isDirectory() ? null : 'it is a symlink or is reached through one';
}

/** Why `path` under `root` may not be removed, or null. Every removal asks this last. */
function guard(path: string, root: string): string | null {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) return 'it is a symlink';
    if (info.uid !== process.getuid!()) return 'it belongs to another user';
    return rootProblem(root) ?? refusal(path, realpathSync(path), root, realpathSync(root));
  } catch (error) {
    return message(error);
  }
}

/** Working directories, programs and open files of the processes this user can see. */
function inUse(path: string): boolean {
  const uses = (link: string) => {
    try {
      const used = readlinkSync(link);
      return used === path || used.startsWith(path + sep);
    } catch {
      return false; // the process ended, or belongs to someone else
    }
  };
  return readdirSync('/proc').filter(name => /^\d+$/.test(name)).some(pid => {
    if (['cwd', 'root', 'exe'].some(name => uses(`/proc/${pid}/${name}`))) return true;
    try {
      return readdirSync(`/proc/${pid}/fd`).some(fd => uses(`/proc/${pid}/fd/${fd}`));
    } catch {
      return false;
    }
  });
}

/**
 * Walks everything under `path`: the newest change anywhere, the space removal would free (a file
 * hard-linked from elsewhere, as pnpm installs are, frees none) and every `.git` inside. Throws
 * on anything it cannot read, so that it is never mistaken for empty.
 */
function survey(path: string): { bytes: number; newest: number; gits: string[] } {
  const links = new Map<string, { seen: number; of: number; bytes: number }>();
  const gits: string[] = [];
  let bytes = 0;
  let newest = 0;
  const walk = (entry: string) => {
    const info = stat(entry);
    if (!info) return;
    newest = Math.max(newest, info.mtimeMs);
    if (!info.isDirectory()) {
      const key = `${info.dev}:${info.ino}`;
      const file = links.get(key) ?? { seen: 0, of: info.nlink, bytes: info.blocks * 512 };
      file.seen += 1;
      links.set(key, file);
      return;
    }
    bytes += info.blocks * 512;
    let names: string[] = [];
    try {
      names = readdirSync(entry);
    } catch (error) {
      if (!missing(error)) throw error;
    }
    for (const name of names) {
      if (name === '.git') gits.push(join(entry, name));
      walk(join(entry, name));
    }
  };
  walk(path);
  for (const file of links.values()) if (file.seen >= file.of) bytes += file.bytes;
  return { bytes, newest, gits };
}

const listTrees = (config: Config) => parseWorktrees(git(config.repo, 'worktree', 'list', '--porcelain', '-z'));
const holdsWorktree = (path: string, trees: Worktree[]) => trees.some(tree => tree.path.startsWith(path + sep));

/** A fresh view of the repository, its branches on GitHub and its pull requests. Throws if unsure. */
function repository(config: Config): { trees: Worktree[]; pulls: Pull[] } {
  const url = git(config.repo, 'remote', 'get-url', 'origin').trim();
  if (![config.origin].flat().includes(url)) throw new Error(`origin is ${url}, not this project on GitHub`);
  // Explicit, so that a narrowed fetch setting cannot leave a deleted branch looking present.
  git(config.repo, 'fetch', '--prune', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*');
  return { trees: listTrees(config), pulls: config.pulls() };
}

function inspect(tree: Worktree, trees: Worktree[], pulls: Pull[]): { verdict: Verdict; bytes: number } {
  const gitDir = git(tree.path, 'rev-parse', '--absolute-git-dir').trim();
  const finished = pulls.some(pull => (pull.state === 'MERGED' || pull.state === 'CLOSED')
    && !pull.isCrossRepository && pull.headRefName === tree.branch && pull.headRefOid === tree.head);
  const onGitHub = finished
    || git(tree.path, 'for-each-ref', '--count=1', '--contains', tree.head, 'refs/remotes/origin/').trim() !== '';
  const changes = git(tree.path, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).length;
  // Lower case marks assume-unchanged and S marks skip-worktree: status reports neither's edits.
  const hidden = git(tree.path, 'ls-files', '-v', '-z').split('\0').filter(line => /^([a-z]|S) /.test(line)).length;
  const valuables = git(tree.path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z')
    .split('\0').filter(entry => entry && !rebuildable(entry));
  const files = survey(tree.path);
  // Git's own records change on a checkout or commit that touches no file in the tree.
  const newest = Math.max(files.newest, survey(gitDir).newest);
  const verdict = judgeWorktree({
    main: tree.path === trees[0].path,
    locked: tree.locked,
    name: basename(tree.path),
    branch: tree.branch,
    openPull: openPull(tree, pulls)?.number,
    inUse: inUse(tree.path),
    idleMs: Date.now() - newest,
    holdsCheckout: holdsWorktree(tree.path, trees) || files.gits.some(path => path !== join(tree.path, '.git')),
    changes,
    hidden,
    midOperation: ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply'].some(name => stat(join(gitDir, name))),
    onGitHub,
    valuables,
  });
  return { verdict, bytes: files.bytes };
}

const label = (tree: Worktree) => `${tree.path} (${tree.branch ?? 'detached'})`;

function planWorktrees(config: Config, result: Plan) {
  try {
    const { trees, pulls } = repository(config);
    for (const tree of trees.slice(1).filter(tree => !tree.prunable)) {
      try {
        const { verdict, bytes } = inspect(tree, trees, pulls);
        if (verdict.action === 'human') result.needsHuman.push(`${label(tree)}: ${verdict.reason}`);
        else if (verdict.action === 'keep') result.kept.push(`${label(tree)}: ${verdict.reason}`);
        else {
          const root = config.worktreeRoots.find(candidate => tree.path.startsWith(candidate + sep));
          const why = root ? guard(tree.path, root) : 'it is not where worktrees are made';
          if (why) result.needsHuman.push(`${label(tree)}: not removed, ${why}`);
          else result.targets.push({ kind: 'worktree', path: tree.path, root: root!, bytes, why: verdict.reason, head: tree.head, branch: tree.branch });
        }
      } catch (error) {
        result.unreadable.push(`${tree.path}: ${message(error)}`);
      }
    }
  } catch (error) {
    result.unreadable.push(`worktrees, none will be removed: ${message(error)}`);
  }
}

const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const subfolders = (path: string): string[] | null => {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(entry => entry.isDirectory() || (entry.isSymbolicLink() && isFolder(join(path, entry.name))))
      .map(entry => entry.name);
  } catch {
    return null;
  }
};

/** Whether a folder target is one this command owns, by name. */
function wanted(config: Config, kind: Target['kind'], path: string, trees: Worktree[]): boolean {
  if (kind === 'temp checkout') return basename(path).startsWith('julia-') && !trees.some(tree => tree.path === path);
  if (kind === 'session folder') return isJuliaSession(basename(path), config.sessionPrefixes) && sessionFolder(basename(path), subfolders) === 'gone';
  return true;
}

const IDLE_FOR = { 'temp checkout': IDLE.temp, 'session folder': IDLE.session, 'test output': IDLE.verifyRun };

/** The case against removing a folder: `recent` is ordinary, `doubt` is for a person. */
function judgeFolder(kind: keyof typeof IDLE_FOR, path: string, root: string, trees: Worktree[]): { recent?: string; doubt?: string; bytes: number } {
  const files = survey(path);
  if (Date.now() - files.newest < IDLE_FOR[kind]) return { recent: 'it changed recently', bytes: 0 };
  if (inUse(path)) return { recent: 'a running process is using it', bytes: 0 };
  if (holdsWorktree(path, trees) || files.gits.length) return { doubt: 'it holds a git checkout, check it for unpushed work', bytes: 0 };
  const why = guard(path, root);
  return why ? { doubt: why, bytes: 0 } : { bytes: files.bytes };
}

/** The names in a cleanup folder. A symlinked folder is reported and not read. */
function entries(root: string, result: Plan): string[] {
  try {
    const why = rootProblem(root);
    if (why) {
      result.needsHuman.push(`${root}: not cleaned, ${why}`);
      return [];
    }
    return readdirSync(root);
  } catch (error) {
    if (!missing(error)) result.unreadable.push(`${root}: ${message(error)}`);
    return [];
  }
}

function planFolders(config: Config, kind: keyof typeof IDLE_FOR, root: string, why: string, trees: Worktree[], result: Plan) {
  for (const name of entries(root, result)) {
    const path = join(root, name);
    try {
      const info = stat(path);
      if (!info?.isDirectory() || info.uid !== process.getuid!() || !wanted(config, kind, path, trees)) continue;
      const found = judgeFolder(kind, path, root, trees);
      if (found.doubt) result.needsHuman.push(`${path}: ${found.doubt}`);
      else if (!found.recent) result.targets.push({ kind, path, root, bytes: found.bytes, why });
    } catch (error) {
      result.unreadable.push(`${path}: ${message(error)}`);
    }
  }
}

export function plan(config: Config): Plan {
  const result: Plan = { targets: [], needsHuman: [], kept: [], unreadable: [] };
  for (const root of config.worktreeRoots) {
    const why = rootProblem(root);
    if (why) result.needsHuman.push(`${root}: worktrees there are not removed, ${why}`);
  }
  planWorktrees(config, result);
  let trees: Worktree[] = [];
  try {
    trees = listTrees(config);
  } catch { /* already reported; every folder is still searched for a .git */ }
  planFolders(config, 'temp checkout', config.tmp, 'untouched for 24 hours', trees, result);
  planFolders(config, 'session folder', config.sessions, 'its folder is gone', trees, result);
  const runs = join(config.scratch, 'verify-julia');
  for (const checkout of entries(runs, result)) {
    const root = join(runs, checkout);
    const info = stat(root);
    if (info?.isDirectory()) planFolders(config, 'test output', root, 'older than 2 days', trees, result);
    else if (info?.isSymbolicLink()) result.needsHuman.push(`${root}: not cleaned, it is a symlink`);
  }
  return result;
}

function removeWorktree(config: Config, target: Target): string | null {
  const { trees, pulls } = repository(config);
  const tree = trees.find(candidate => candidate.path === target.path);
  if (!tree) return 'it is no longer a worktree';
  if (tree.head !== target.head || tree.branch !== target.branch) return 'its commit or branch changed';
  const { verdict } = inspect(tree, trees, pulls);
  if (verdict.action !== 'remove') return verdict.reason;
  const why = guard(target.path, target.root);
  if (why) return why;
  // Never --force: git's own refusal of a changed worktree is the last guard.
  git(trees[0].path, 'worktree', 'remove', '--', target.path);
  return null;
}

function removeFolder(config: Config, kind: keyof typeof IDLE_FOR, target: Target): string | null {
  const trees = listTrees(config);
  if (!wanted(config, kind, target.path, trees)) return 'its folder is no longer known to be gone';
  const found = judgeFolder(kind, target.path, target.root, trees);
  const why = found.recent ?? found.doubt ?? guard(target.path, target.root);
  if (why) return why;
  rmSync(target.path, { recursive: true });
  return null;
}

/** A checkout's test folder, once its last run is gone. `rmdir` refuses one with anything in it. */
function removeEmptyParent(config: Config, run: string) {
  const parent = dirname(run);
  if (guard(parent, join(config.scratch, 'verify-julia'))) return;
  try {
    rmdirSync(parent);
  } catch { /* it still has runs in it */ }
}

export function apply(config: Config, planned: Plan): Plan {
  const needsHuman = [...planned.needsHuman];
  for (const target of planned.targets) {
    try {
      const why = target.kind === 'worktree' ? removeWorktree(config, target) : removeFolder(config, target.kind, target);
      if (why) needsHuman.push(`${target.path}: not removed, ${why}`);
      else if (target.kind === 'test output') removeEmptyParent(config, target.path);
    } catch (error) {
      needsHuman.push(`${target.path}: could not remove, ${message(error)}`);
    }
  }
  return { ...planned, needsHuman };
}
