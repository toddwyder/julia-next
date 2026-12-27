// The disk side of `pnpm clean-server`. The folders are passed in.
//
// It removes two kinds of folder, both made afresh by the next test run: old verify-julia runs and
// old temp folders with a name Julia's tooling gives. Everything else it only reports. Listing
// writes nothing: no fetch, no git command that could touch the repository.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, type Stats } from 'node:fs';
import { dirname, join, sep } from 'node:path';

import {
  age, IDLE_BEFORE_REMOVAL, isCheckoutName, isJuliaSession, isRunName, isTempName, isUtf8, parseMounts,
  parseWorktrees, size, within,
} from './clean-server-plan.ts';

export type Config = {
  repo: string;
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

export type Target = { path: string; bytes: number; age: string };
export type Plan = { targets: Target[]; needsHuman: string[]; unreadable: string[] };

const message = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const lstat = (config: Config, path: string | Buffer) => (config.lstat ?? lstatSync)(path);
const mounts = (config: Config) => (config.mounts ?? (() => parseMounts(readFileSync('/proc/self/mountinfo', 'utf8'))))();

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
function survey(config: Config, path: string, device: number): Survey {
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
    if (has.has('.git')) reasons.add('it holds a git checkout');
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
function judge(config: Config, path: string): Verdict {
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
  const found = survey(config, path, device);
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
      else result.targets.push({ path, bytes: verdict.bytes, age: age(Date.now() - verdict.newest) });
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

/** One line for something only a person removes. */
function mention(config: Config, path: string, what: string, result: Plan) {
  try {
    const info = lstat(config, path);
    if (!info.isDirectory()) return;
    const found = survey(config, path, info.dev);
    result.needsHuman.push(`${path}: ${what}, ${size(found.bytes)}, ${age(Date.now() - found.newest)}`);
  } catch (error) {
    result.needsHuman.push(`${path}: ${what}, size and age unknown (${message(error)})`);
  }
}

function listReports(config: Config, result: Plan) {
  let trees: { path: string; branch?: string }[] = [];
  try {
    // Listing worktrees only reads. `GIT_*` variables could point it at another repository.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))) as NodeJS.ProcessEnv;
    trees = parseWorktrees(execFileSync('git', ['--no-optional-locks', 'worktree', 'list', '--porcelain', '-z'], { cwd: config.repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (error) {
    result.unreadable.push(`worktrees: ${message(error)}`);
  }
  for (const tree of trees.slice(1)) mention(config, tree.path, `worktree (${tree.branch ?? 'detached'})`, result);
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
  const result: Plan = { targets: [], needsHuman: [], unreadable: [] };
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

export function apply(config: Config, planned: Plan): Plan {
  const needsHuman = [...planned.needsHuman];
  for (const { path } of planned.targets) {
    try {
      const why = remove(config, path);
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
