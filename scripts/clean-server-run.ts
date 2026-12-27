// The disk side of `pnpm clean-server`. The folders are passed in.
//
// It removes old verify-julia runs and old temp folders with a name Julia's tooling gives, both
// made afresh by the next test run, and worktrees that hold nothing GitHub does not: those whose
// pull request is finished, and detached ones. Everything else it only reports. Listing writes nothing: no fetch, no
// git command that changes the repository.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, type Stats } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

import {
  age, IDLE_BEFORE_REMOVAL, isCheckoutName, isJuliaSession, isRebuildable, isRunName, isTempName, isUtf8,
  OVERDUE_AFTER, parseMounts, parseWorktrees, pullRefusal, size, within, type Pull, type Worktree,
} from './clean-server-plan.ts';

export type Config = {
  repo: string;
  /** The addresses `origin` may have. Any other and no worktree is removed. */
  origin: string[];
  pulls: () => Pull[];
  /** Where T3 makes this repo's worktrees. */
  worktreeHome: string;
  tmp: string;
  sessions: string;
  sessionPrefixes: string[];
  scratch: string;
  /** Replaced in tests, which cannot mount anything. */
  lstat?: (path: string | Buffer) => Stats;
  mounts?: () => string[];
};

export type Target = { path: string; bytes: number; age: string; why: string; worktree?: Worktree };
/** `fresh` holds the `needsHuman` lines too new for `--check` to count. */
export type Plan = { targets: Target[]; needsHuman: string[]; fresh: string[]; unreadable: string[] };

const message = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const lstat = (config: Config, path: string | Buffer) => (config.lstat ?? lstatSync)(path);
const mounts = (config: Config) => (config.mounts ?? (() => parseMounts(readFileSync('/proc/self/mountinfo', 'utf8'))))();

/** `GIT_*` variables are dropped, since they can point git at another repository. */
function git(cwd: string, ...args: string[]): string {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_TERMINAL_PROMPT: '0' } as unknown as NodeJS.ProcessEnv;
  return execFileSync('git', ['--no-optional-locks', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
}

/** Names as bytes, since a name need not be valid UTF-8. A missing folder has none. */
function names(folder: string | Buffer): Buffer[] {
  try {
    return readdirSync(folder, { encoding: 'buffer' });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

type Survey = { bytes: number; newest: number; reasons: string[] };

/**
 * Walks everything under `path` without following links: its size, its newest change, and every
 * reason it could be more than disposable output. Throws on anything it cannot read.
 */
function survey(config: Config, path: string, device: number, checkout = false): Survey {
  const reasons = new Set<string>();
  let bytes = 0;
  let newest = 0;
  const walk = (entry: Buffer) => {
    let info: Stats;
    try {
      info = lstat(config, entry);
    } catch (error) {
      if (missing(error)) return;
      throw error;
    }
    newest = Math.max(newest, info.mtimeMs);
    bytes += info.blocks * 512;
    if (info.dev !== device) {
      reasons.add('another filesystem is mounted inside it');
      return;
    }
    if (!info.isDirectory()) return;
    const children = names(entry);
    const has = new Set(children.map(child => child.toString('latin1')));
    // A worktree's own `.git` is what makes it one.
    if (has.has('.git') && !(checkout && entry.toString() === path)) reasons.add('it holds a git checkout');
    if (has.has('HEAD') && has.has('objects') && has.has('refs')) reasons.add('it holds a bare git repository');
    for (const child of children) {
      if (!isUtf8(child)) reasons.add('it holds a file name that is not valid UTF-8');
      walk(Buffer.concat([entry, Buffer.from(sep), child]));
    }
  };
  walk(Buffer.from(path));
  return { bytes, newest, reasons: [...reasons] };
}

/**
 * Every working directory, root, program, open file and mapped file of the processes this user
 * can see, byte for byte (`latin1`).
 */
function openPaths(): string[] {
  const paths: string[] = [];
  const attempt = (read: () => void) => {
    try {
      read();
    } catch { /* the process ended, or belongs to someone else */ }
  };
  const link = (path: string) => attempt(() => paths.push(readlinkSync(path, { encoding: 'buffer' }).toString('latin1')));
  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    for (const name of ['cwd', 'root', 'exe']) link(`/proc/${pid}/${name}`);
    attempt(() => readdirSync(`/proc/${pid}/fd`).forEach(fd => link(`/proc/${pid}/fd/${fd}`)));
    attempt(() => {
      for (const line of readFileSync(`/proc/${pid}/maps`, 'latin1').split('\n')) {
        const at = line.indexOf('/');
        if (at >= 0) paths.push(line.slice(at));
      }
    });
  }
  return paths;
}

function inUse(path: string): boolean {
  const bytes = Buffer.from(path).toString('latin1');
  return openPaths().some(open => within(open, bytes));
}

/** Null if `folder` is a real directory reached through no symlink, or is not there at all. */
function parentProblem(config: Config, folder: string): string | null {
  try {
    return lstat(config, folder).isDirectory() && realpathSync(folder) === folder ? null : 'it is not a real directory, or is reached through a symlink';
  } catch (error) {
    return missing(error) ? null : message(error);
  }
}

type Verdict = { skip?: 'recent' | 'open'; doubt?: string; bytes: number; newest: number; identity: string };

/** The whole case for removing `path`. Listing asks it, and so does removal, just before. */
function judge(config: Config, path: string, checkout = false): Verdict {
  const none = { bytes: 0, newest: 0, identity: '' };
  const parent = dirname(path);
  const unsafe = parentProblem(config, parent);
  if (unsafe) return { ...none, doubt: `the folder it is in: ${unsafe}` };
  const info = lstat(config, path);
  if (info.isSymbolicLink()) return { ...none, doubt: 'it is a symlink' };
  if (!info.isDirectory()) return { ...none, doubt: 'it is not a directory' };
  if (info.uid !== process.getuid!()) return { ...none, doubt: 'it belongs to another user' };
  const device = lstat(config, parent).dev;
  // A bind mount of the same filesystem keeps its device number, so the mount table is read too.
  if (info.dev !== device || mounts(config).some(point => within(point, path))) return { ...none, doubt: 'something is mounted there' };
  const found = survey(config, path, device, checkout);
  // Git's own record of a worktree changes on a commit or checkout that touches no file in it.
  if (checkout) found.newest = Math.max(found.newest, survey(config, git(path, 'rev-parse', '--absolute-git-dir').trim(), device).newest);
  const verdict = { bytes: found.bytes, newest: found.newest, identity: `${info.dev}:${info.ino}` };
  if (Date.now() - found.newest < IDLE_BEFORE_REMOVAL) return { ...verdict, skip: 'recent' };
  if (inUse(path)) return { ...verdict, skip: 'open' };
  return found.reasons.length ? { ...verdict, doubt: found.reasons.join(', ') } : verdict;
}

/** The entries of a folder that is safe to read, with names that are not UTF-8 reported. */
function entries(config: Config, folder: string, result: Plan): string[] {
  try {
    const unsafe = parentProblem(config, folder);
    if (unsafe) {
      result.needsHuman.push(`${folder}: not read, ${unsafe}`);
      return [];
    }
    return names(folder).flatMap(name => {
      if (isUtf8(name)) return [name.toString('utf8')];
      result.needsHuman.push(`${folder}: holds a name that is not valid UTF-8 (${name.toString('hex')}), left alone`);
      return [];
    });
  } catch (error) {
    result.unreadable.push(`${folder}: ${message(error)}`);
    return [];
  }
}

const runsOf = (config: Config) => join(config.scratch, 'verify-julia');

function listTargets(config: Config, result: Plan) {
  const consider = (path: string) => {
    try {
      // Another user's folders are theirs to clean, and are not news.
      if (lstat(config, path).uid !== process.getuid!()) return;
      const verdict = judge(config, path);
      if (verdict.skip) return;
      if (verdict.doubt) result.needsHuman.push(`${path}: not removed, ${verdict.doubt}`);
      else result.targets.push({ path, bytes: verdict.bytes, age: age(Date.now() - verdict.newest), why: 'made again by the next test run' });
    } catch (error) {
      result.unreadable.push(`${path}: ${message(error)}`);
    }
  };
  const runs = runsOf(config);
  for (const checkout of entries(config, runs, result).filter(isCheckoutName)) {
    const folder = join(runs, checkout);
    for (const run of entries(config, folder, result).filter(isRunName)) consider(join(folder, run));
  }
  for (const name of entries(config, config.tmp, result).filter(isTempName)) consider(join(config.tmp, name));
}

const listTrees = (config: Config) => parseWorktrees(git(config.repo, 'worktree', 'list', '--porcelain', '-z'));

/**
 * Removing a worktree deletes its own HEAD reflog and private refs. Whether those lead to any
 * commit that no branch, its branch's reflog, or the pull request would still hold.
 */
function holdsPrivateHistory(tree: Worktree): boolean {
  if (git(tree.path, 'for-each-ref', 'refs/worktree/', 'refs/bisect/').trim()) return true;
  const logged = (ref: string) => git(tree.path, 'log', '-g', '--format=%H', ref, '--').split('\n').filter(Boolean);
  const kept = [tree.head, ...(tree.branch ? logged(`refs/heads/${tree.branch}`) : [])];
  return git(tree.path, 'rev-list', '--max-count=1', ...logged('HEAD'), '--not', ...kept, '--branches', '--remotes', '--tags').trim() !== '';
}

/**
 * Why a detached worktree stays, or null. No pull request vouches for it, so its commit must be on
 * origin/main or on a branch origin has now. `ls-remote` asks without changing any ref here; a
 * branch whose tip has not been fetched is not counted.
 */
function detachedRefusal(config: Config, tree: Worktree): string | null {
  const gitDir = git(tree.path, 'rev-parse', '--absolute-git-dir').trim();
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply'].some(name => lstatSync(join(gitDir, name), { throwIfNoEntry: false }))) {
    return 'a merge or rebase is half done';
  }
  const present = (commit: string) => {
    try {
      git(config.repo, 'cat-file', '-e', `${commit}^{commit}`);
      return true;
    } catch {
      return false;
    }
  };
  const branches = git(config.repo, 'ls-remote', '--heads', 'origin').split('\n').filter(Boolean).map(line => line.split('\t')[0]);
  const held = ['refs/remotes/origin/main', ...branches].filter(present);
  const onGitHub = held.length > 0 && !git(tree.path, 'rev-list', '--max-count=1', tree.head, '--not', ...held).trim();
  return onGitHub ? null : 'its commit is not on a branch of origin';
}

/** Why a worktree stays, or null if it may go. Listing asks it, and so does removal, just before. */
function keepReason(config: Config, tree: Worktree, trees: Worktree[], pulls: Pull[]): string | null {
  const common = (cwd: string) => realpathSync(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  if (tree.path === trees[0].path) return 'main checkout';
  if (within(realpathSync(config.repo), tree.path)) return 'this command runs in it';
  if (common(tree.path) !== common(config.repo)) return 'it belongs to another repository';
  if (!config.origin.includes(git(tree.path, 'remote', 'get-url', 'origin').trim())) return 'origin is not this project on GitHub';
  if (tree.locked) return 'locked';
  const unfinished = tree.branch ? pullRefusal(tree, pulls) : detachedRefusal(config, tree);
  if (unfinished) return unfinished;
  if (git(tree.path, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none').trim()) return 'uncommitted changes';
  const ignored = git(tree.path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z')
    .split('\0').filter(entry => entry && !isRebuildable(entry));
  if (ignored.length) return `ignored files would be lost: ${ignored.slice(0, 3).join(', ')}${ignored.length > 3 ? ` and ${ignored.length - 3} more` : ''}`;
  // Lower case marks assume-unchanged and S marks skip-worktree: status reports neither's edits.
  if (git(tree.path, 'ls-files', '-v', '-z').split('\0').some(line => /^([a-z]|S) /.test(line))) return 'files marked for git to ignore edits to';
  if (holdsPrivateHistory(tree)) return 'its own history holds commits found nowhere else';
  if (trees.some(other => other.path.startsWith(tree.path + sep))) return 'another worktree is inside it';
  const verdict = judge(config, tree.path, true);
  if (verdict.skip) return verdict.skip === 'recent' ? 'changed in the last 2 days' : 'a process is using it';
  return verdict.doubt ?? null;
}

/** One line for something only a person removes, with its size and age. */
function mention(config: Config, path: string, what: string, result: Plan) {
  try {
    const info = lstat(config, path);
    if (!info.isDirectory()) return;
    const found = survey(config, path, info.dev);
    const idle = Date.now() - found.newest;
    const line = `${path}: ${what}, ${size(found.bytes)}, ${age(idle)}`;
    result.needsHuman.push(line);
    if (idle < OVERDUE_AFTER) result.fresh.push(line);
  } catch (error) {
    result.needsHuman.push(`${path}: ${what}, size and age unknown (${message(error)})`);
  }
}

function listWorktrees(config: Config, result: Plan): Worktree[] {
  let trees: Worktree[] = [];
  try {
    trees = listTrees(config);
  } catch (error) {
    result.unreadable.push(`worktrees: ${message(error)}`);
  }
  let pulls: Pull[] | null = null;
  try {
    pulls = config.pulls();
  } catch (error) {
    result.unreadable.push(`pull requests, so no worktree is removed: ${message(error)}`);
  }
  for (const tree of trees.slice(1)) {
    const what = `worktree (${tree.branch ?? 'detached'})`;
    try {
      // A name that is not valid UTF-8 arrives with this mark in place of its bytes.
      const why = tree.path.includes('\uFFFD') ? 'its path is not valid UTF-8'
        : pulls ? keepReason(config, tree, trees, pulls) : 'pull requests could not be read';
      if (why) {
        mention(config, tree.path, `${what}, ${why}`, result);
      } else {
        const found = judge(config, tree.path, true);
        result.targets.push({ path: tree.path, bytes: found.bytes, age: age(Date.now() - found.newest), why: `${tree.branch ? 'its PR is finished' : 'detached at a commit on GitHub'} and it holds nothing else`, worktree: tree });
      }
    } catch (error) {
      mention(config, tree.path, `${what}, could not be checked (${message(error)})`, result);
    }
  }
  return trees;
}

function listReports(config: Config, result: Plan) {
  const trees = listWorktrees(config, result);
  const loose = (folder: string, what: string, wanted: (name: string) => boolean) => {
    for (const name of entries(config, folder, result).filter(wanted)) {
      const path = join(folder, name);
      if (!trees.some(tree => tree.path === path)) mention(config, path, what, result);
    }
  };
  loose(config.worktreeHome, 'folder that is not a worktree', () => true);
  loose(config.sessions, 'session folder', name => isJuliaSession(name, config.sessionPrefixes));
  // verify-julia is cleaned above, and emulator-runs is the emulators' own record.
  loose(config.scratch, 'scratch folder', name => name !== 'verify-julia' && name !== 'emulator-runs');
  loose(config.tmp, 'temp folder', name => name.startsWith('julia-'));
}

export function plan(config: Config): Plan {
  const result: Plan = { targets: [], needsHuman: [], fresh: [], unreadable: [] };
  listTargets(config, result);
  listReports(config, result);
  return result;
}

function remove(config: Config, path: string): string | null {
  const verdict = judge(config, path);
  if (verdict.skip) return verdict.skip === 'recent' ? 'it changed since it was listed' : 'a process has it open';
  if (verdict.doubt) return verdict.doubt;
  // The last look, with nothing between it and the removal: still the same real directory.
  const info = lstat(config, path);
  if (!info.isDirectory() || `${info.dev}:${info.ino}` !== verdict.identity || realpathSync(path) !== path) return 'it was replaced while being checked';
  rmSync(path, { recursive: true });
  return null;
}

function removeWorktree(config: Config, planned: Worktree): string | null {
  const trees = listTrees(config);
  const tree = trees.find(candidate => candidate.path === planned.path);
  if (!tree || tree.head !== planned.head || tree.branch !== planned.branch) return 'its commit or branch changed';
  const why = keepReason(config, tree, trees, config.pulls());
  if (why) return why;
  if (!lstat(config, tree.path).isDirectory() || realpathSync(tree.path) !== tree.path) return 'it was replaced while being checked';
  // Never --force: git's own refusal of a changed worktree is the last guard.
  git(trees[0].path, 'worktree', 'remove', '--', tree.path);
  // `rmdir` refuses a folder with anything in it.
  if (names(dirname(tree.path)).some(name => name.toString() === basename(tree.path))) rmdirSync(tree.path);
  return null;
}

export function apply(config: Config, planned: Plan): Plan {
  const needsHuman = [...planned.needsHuman];
  for (const { path, worktree } of planned.targets) {
    try {
      const why = worktree ? removeWorktree(config, worktree) : remove(config, path);
      if (why) needsHuman.push(`${path}: not removed, ${why}`);
      else if (dirname(dirname(path)) === runsOf(config) && !parentProblem(config, dirname(path))) {
        // A checkout's folder, once its last run is gone. `rmdir` refuses one with anything in it.
        if (!names(dirname(path)).length) rmdirSync(dirname(path));
      }
    } catch (error) {
      needsHuman.push(`${path}: could not remove, ${message(error)}`);
    }
  }
  return { ...planned, needsHuman };
}
