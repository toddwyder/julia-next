// The disk side of `pnpm clean-server`. The folders, what GitHub answers and the processes to
// look at are passed in.
//
// It removes old verify-julia runs, and worktrees whose commit GitHub shows it has and which hold
// nothing but what is made again. `clean-server-scratch.ts` adds temp files, scratch folders, logs and the builds of
// finished worktrees. Anything it cannot prove keeps the thing. A kept thing an agent made is listed
// as kept (`agentRoot`); only what a person could have made waits for a person.
// Listing writes nothing and runs nothing a repository is configured to run.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, type Stats } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import {
  age, decodeOctal, IDLE_BEFORE_REMOVAL, isAgentTempName, isAgentWorktreeName, isCheckoutName, isJuliaSession, isRebuildable, isRunName, isUserService, isUtf8,
  OVERDUE_AFTER, parseMounts, parseWorktrees, pullRefusal, REPOSITORY, restFor, size, within, type Pull, type Worktree,
} from './clean-server-plan.ts';
import { listExtras, type Extras } from './clean-server-scratch.ts';

export type Config = {
  repo: string;
  /** The addresses `origin` may have. Any other and no worktree is removed. */
  origin: string[];
  pulls: () => Pull[];
  /** A `gh api` read of one path, parsed. */
  ask: (path: string) => unknown;
  /** Where T3 makes this repo's worktrees. */
  worktreeHome: string;
  tmp: string;
  sessions: string;
  /** The home folder, where agents also leave `julia-wt-*` worktrees. */
  home?: string;
  sessionPrefixes: string[];
  scratch: string;
  /** Where scratch used to be kept. It is cleaned like `scratch` until it is empty. */
  oldScratch?: string;
  /** The standard scratch folders, where what was left goes without the throwaway marker. */
  leftoverRoots?: string[];
  /** Mount points that may sit above a cleanup folder: the disk it is on. */
  disks?: string[];
  /** Temp, logs, builds and the store. Without it only runs and worktrees are cleaned. */
  extras?: Extras;
  /** The rest are replaced in tests, which cannot mount anything or read every process. */
  lstat?: (path: string | Buffer) => Stats;
  /** When this very folder was made or last changed itself, which a copy cannot date back. */
  born?: (path: string) => number;
  mounts?: () => string[];
  pids?: () => string[];
  proc?: string;
  owner?: (dir: string) => number;
  rename?: (from: string, to: string) => void;
};

/** `remove` is how a target that is neither a run nor a worktree goes: null, or why it stayed. */
export type Target = { path: string; bytes: number; age: string; why: string; worktree?: Worktree; state?: string; remove?: () => string | null };
/** `fresh` holds the `needsHuman` lines too new for `--check` to count. */
export type Plan = { targets: Target[]; needsHuman: string[]; fresh: string[]; unreadable: string[]; refused: string[] };

export const QUARANTINE = '.clean-server-quarantine-';
export const message = (error: unknown) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
export const missing = (error: unknown) => ['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '');
export const lstat = (config: Config, path: string | Buffer) => (config.lstat ?? lstatSync)(path);
export const born = (config: Config, path: string) => (config.born ?? (made => {
  const info = lstatSync(made);
  return Math.max(info.birthtimeMs, info.ctimeMs);
}))(path);
export const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const mounts = (config: Config) => (config.mounts ?? (() => parseMounts(readFileSync('/proc/self/mountinfo', 'utf8'))))();

/**
 * Every git call. Nothing the repository configures is run, no replace ref changes what a commit
 * holds, and `GIT_*` variables, which can point git at another repository, are dropped.
 */
export function git(cwd: string, ...args: string[]): string {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0',
  } as unknown as NodeJS.ProcessEnv;
  const safe = ['--no-replace-objects', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.untrackedCache=false'];
  return execFileSync('git', [...safe, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
}

/** Names as bytes, since a name need not be valid UTF-8. A missing folder has none. */
export function names(folder: string | Buffer): Buffer[] {
  try {
    return readdirSync(folder, { encoding: 'buffer' });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

/** `repos` are the folders that are a git checkout or a bare repository. */
type Survey = { bytes: number; newest: number; reasons: string[]; repos: string[] };
export const GIT_REASONS = ['it holds a git checkout', 'it holds a bare git repository'];

/**
 * Walks everything under `path` without following links: its size, its newest change, and every
 * reason it could be more than disposable output. Throws on anything it cannot read.
 */
export function survey(config: Config, path: string, device: number, checkout = false): Survey {
  const reasons = new Set<string>();
  const repos = new Set<string>();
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
    if (info.uid !== process.getuid!()) reasons.add('it holds a file of another user');
    if (!info.isDirectory()) return;
    const children = names(entry);
    const has = new Set(children.map(child => child.toString('latin1')));
    // A worktree's own `.git` is what makes it one.
    if (has.has('.git') && !(checkout && entry.toString() === path)) {
      reasons.add(GIT_REASONS[0]);
      repos.add(entry.toString());
    }
    if (has.has('HEAD') && has.has('objects') && has.has('refs')) {
      reasons.add(GIT_REASONS[1]);
      if (basename(entry.toString()) !== '.git') repos.add(entry.toString());
    }
    for (const child of children) {
      if (!isUtf8(child)) reasons.add('it holds a file name that is not valid UTF-8');
      walk(Buffer.concat([entry, Buffer.from(sep), child]));
    }
  };
  walk(Buffer.from(path));
  return { bytes, newest, reasons: [...reasons], repos: [...repos] };
}

const allPids = (proc: string) => readdirSync(proc).filter(name => /^\d+$/.test(name));
const owner = (dir: string) => statSync(dir).uid;

const PF_KTHREAD = 0x00200000;
const CAP_DAC = 0x6n; // CAP_DAC_OVERRIDE and CAP_DAC_READ_SEARCH

const read = (dir: string, name: string) => readFileSync(`${dir}/${name}`, 'latin1').trimEnd();

/** An exited process or a kernel thread holds no folder of ours. */
function holdsNothing(dir: string): boolean {
  const fields = read(dir, 'stat').slice(read(dir, 'stat').lastIndexOf(')') + 2).split(' ');
  return 'ZX'.includes(fields[0]) || (Number(fields[6]) & PF_KTHREAD) !== 0;
}

/** Whether another user's permissions stop it from entering `path`: some folder on the way is shut to it. */
function shutOut(config: Config, dir: string, path: string): boolean {
  const status = read(dir, 'status');
  const field = (name: string) => new RegExp(`^${name}:(.*)$`, 'm').exec(status)![1].trim().split(/\s+/);
  const uid = Number(field('Uid')[3]);
  if (uid === 0 || (BigInt(`0x${field('CapEff')[0]}`) & CAP_DAC) !== 0n) return false;
  const gids = new Set([field('Gid')[3], ...field('Groups')].map(Number));
  // `path` is reached through no symlink, so `lstat` sees each folder itself.
  for (let folder = path; ; folder = dirname(folder)) {
    const info = lstat(config, folder);
    const bit = info.uid === uid ? 0o100 : gids.has(info.gid) ? 0o010 : 0o001;
    if (!(info.mode & bit)) return true;
    if (folder === dirname(folder)) return false;
  }
}

const inUnit = (unit: string, other: string) => unit === other || unit.startsWith(`${other}/`);

/** A service the system started, in a unit where none of our processes run, was not started by us. */
function systemService(dir: string, ours: string[]): boolean {
  const unit = read(dir, 'cgroup');
  return /^0::\/(system\.slice\/|init\.scope$)/.test(unit) && !ours.some(own => inUnit(own, unit) || inUnit(unit, own));
}

/** The daemons a `sudo` session can leave behind, by the name the kernel keeps (15 characters). */
const LEFTOVER_DAEMONS = new Map([['dbus-daemon', 'dbus-daemon'], ['gnome-keyring-d', 'gnome-keyring-daemon']]);
/** Boot time is kept in whole seconds, and the clock can be nudged. */
const CLOCK_SLACK = 60_000;

/**
 * Whether this is one of those, root's, and running since before the worktree `path` was made. It
 * started with no folder there to be in. It could have moved in since; these two do not.
 */
function olderDaemon(proc: string, dir: string, path: string): boolean {
  const program = LEFTOVER_DAEMONS.get(read(dir, 'comm'));
  if (!program || basename(read(dir, 'cmdline').split('\0')[0]) !== program) return false;
  if (!/^Uid:\t0\t0\t0\t0$/m.test(read(dir, 'status'))) return false;
  const stat = read(dir, 'stat');
  const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
  const booted = Number(/^btime (\d+)$/m.exec(readFileSync(`${proc}/stat`, 'latin1'))?.[1]);
  const perSecond = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', timeout: 10_000 }));
  const made = statSync(path).birthtimeMs;
  // A missing number makes this false, as does a filesystem that records no creation time.
  return made > 0 && (booted + ticks / perSecond) * 1000 + CLOCK_SLACK < made;
}

/** Whether a process that cannot be looked into could still not be using `path`. Unsure is no. */
function irrelevant(config: Config, proc: string, dir: string, uid: number, path: string, ours: string[], worktree: boolean): boolean {
  try {
    if (holdsNothing(dir)) return true;
    if (uid === process.getuid!()) return isUserService(read(dir, 'comm'), read(dir, 'cgroup'), uid);
    return shutOut(config, dir, path) || systemService(dir, ours) || (worktree && olderDaemon(proc, dir, path));
  } catch (error) {
    return missing(error);
  }
}

/** What one process holds, read once. `blind` is that some of it could not be read. */
type Held = { pid: string; dir: string; uid: number | string; name?: string; blind: boolean; held: [why: string, open: string | undefined][]; command: string; environment: string };
export type Holdings = { proc: string; processes: Held[]; ours: string[]; unreadable: string[] };

const named = (proc: string, pid: string, uid: number | string, why: string) => {
  let name = '?';
  try {
    name = read(`${proc}/${pid}`, 'comm');
  } catch {
    // Gone, or unreadable: the number still says which.
  }
  return `pid ${pid}, user ${uid}, ${name}: ${why}`;
};

/** Every process's working folder, root, program, open and mapped files, and command line. */
export function holdings(config: Config): Holdings {
  const proc = config.proc ?? '/proc';
  const unreadable: string[] = [];
  const all = (config.pids ?? (() => allPids(proc)))().flatMap(pid => {
    const dir = `${proc}/${pid}`;
    try {
      return [{ pid, dir, uid: (config.owner ?? owner)(dir) }];
    } catch (error) {
      if (!missing(error)) unreadable.push(named(proc, pid, '?', 'cannot be read'));
      return [];
    }
  });
  const ours = all.filter(entry => entry.uid === process.getuid!()).flatMap(({ dir }) => {
    try {
      return [read(dir, 'cgroup')];
    } catch {
      return [];
    }
  });
  const processes = all.map(({ pid, dir, uid }): Held => {
    let blind = false;
    const attempt = <T>(read: () => T): T | undefined => {
      try {
        return read();
      } catch (error) {
        if (!missing(error)) blind = true;
        return undefined;
      }
    };
    const link = (name: string) => attempt(() => readlinkSync(`${dir}/${name}`, { encoding: 'buffer' }).toString('latin1'));
    const held: Held['held'] = [
      ['its working folder is inside', link('cwd')],
      ['its root is inside', link('root')],
      ['it runs a program inside', link('exe')],
      ...(attempt(() => readdirSync(`${dir}/fd`)) ?? []).map((fd): [string, string | undefined] => ['it has a file inside open', link(`fd/${fd}`)]),
    ];
    // A folder a process was only told of, as by TMPDIR, is one it may be about to write to.
    const environment = attempt(() => readFileSync(`${dir}/environ`, 'latin1')) ?? '';
    for (const variable of environment.split('\0')) {
      for (const value of variable.slice(variable.indexOf('=') + 1).split(':')) {
        if (value.startsWith('/')) held.push(['its environment names it', value]);
      }
    }
    for (const line of (attempt(() => readFileSync(`${dir}/maps`, 'latin1')) ?? '').split('\n')) {
      const at = line.indexOf('/');
      if (at >= 0) held.push(['it has a file inside mapped', decodeOctal(line.slice(at))]);
    }
    const command = attempt(() => readFileSync(`${dir}/cmdline`, 'latin1')) ?? '';
    const name = attempt(() => read(dir, 'comm'));
    return { pid, dir, uid, name, blind, held, command, environment };
  });
  return { proc, processes, ours, unreadable };
}

const IN_USE = 'a process is using it';

/**
 * Why `path` cannot be called unused, or null, naming every process that says so. A process counts
 * if its working directory, root, program, an open or mapped file is inside, or its command line
 * names the path. One that cannot be read might be any of those, unless what can be read shows it
 * is not. Paths are compared byte for byte (`latin1`).
 */
export function processUse(config: Config, path: string, worktree: boolean, look: Holdings = holdings(config)): string | null {
  const target = Buffer.from(path).toString('latin1');
  const { proc, ours } = look;
  const inUse: string[] = [];
  const unreadable = [...look.unreadable];
  for (const { pid, dir, uid, blind, held, command } of look.processes) {
    const holds = held.find(([, open]) => open !== undefined && within(open, target))?.[0]
      ?? (command.includes(target) ? 'its command line names it' : undefined);
    if (holds) inUse.push(named(proc, pid, uid, holds));
    else if (blind && !irrelevant(config, proc, dir, uid as number, path, ours, worktree)) unreadable.push(named(proc, pid, uid, 'cannot be read'));
  }
  const reasons = [
    ...(inUse.length ? [`${IN_USE} (${inUse.join('; ')})`] : []),
    ...(unreadable.length ? [`cannot prove unused (${unreadable.join('; ')})`] : []),
  ];
  return reasons.join(', ') || null;
}

/** Null if `folder` is a real directory reached through no symlink, or is not there at all. */
export function parentProblem(config: Config, folder: string): string | null {
  try {
    return lstat(config, folder).isDirectory() && realpathSync(folder) === folder ? null : 'it is not a real directory, or is reached through a symlink';
  } catch (error) {
    return missing(error) ? null : message(error);
  }
}

/**
 * Why the way from the cleanup folder `root` down to `path` is not plain, or null: each step a real
 * directory on the root's device, and nothing mounted on any of them or anywhere inside `path`.
 */
export function wayProblem(config: Config, path: string, root: string): string | null {
  const unsafe = parentProblem(config, root);
  if (unsafe) return `the cleanup folder: ${unsafe}`;
  if (path === root || !within(path, root)) return 'it is outside the cleanup folder';
  const base = lstat(config, root);
  // A directory has at least two links, its name and its own `.`.
  if (!base.isDirectory() || base.nlink < 2) return 'the cleanup folder is not an ordinary directory';
  if (lstat(config, dirname(root)).dev !== base.dev) return 'the cleanup folder is mounted';
  let step = root;
  for (const part of relative(root, path).split(sep)) {
    step = join(step, part);
    const info = lstat(config, step);
    if (info.isSymbolicLink()) return 'it is, or is reached through, a symlink';
    if (!info.isDirectory()) return 'it is not a directory';
    if (info.dev !== base.dev) return 'something is mounted there';
  }
  // A bind mount of the same filesystem keeps its device number and its real path, so the mount
  // table is read too: nothing but `/` itself may be mounted on the way down, or inside.
  let points: string[] = [];
  try {
    points = mounts(config);
  } catch {
    // Left empty: a table without `/` was not read.
  }
  if (!points.includes('/')) return 'the mount table cannot be read';
  const theDisk = (point: string) => point === '/' || ((config.disks ?? []).includes(point) && within(root, point));
  if (points.some(point => !theDisk(point) && (within(point, path) || within(path, point)))) return 'something is mounted there';
  return null;
}

type Verdict = { skip?: 'recent'; doubt?: string; bytes: number; newest: number; identity: string };

/** Why verify-julia may still be using a run folder, or null: every checkout's `run.json` is read. */
function activeRun(config: Config, path: string): string | null {
  for (const file of runsOf(config).flatMap(runs => names(runs).map(String).filter(isCheckoutName).map(checkout => join(runs, checkout, 'run.json')))) {
    let evidence: unknown;
    try {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) continue;
      evidence = info.isFile() ? (JSON.parse(readFileSync(file, 'utf8')) as { evidenceDir?: unknown } | null)?.evidenceDir : undefined;
    } catch (error) {
      if (missing(error)) continue;
    }
    if (typeof evidence !== 'string') return `${file}: run.json cannot be read`;
    if (within(resolve(evidence), path) || within(path, resolve(evidence))) return 'run.json names it as an active run';
  }
  return null;
}

/**
 * When git last wrote down a commit, checkout or fetch of a worktree, which may touch no file in it.
 * Its index and its folders do not count: `git status` rewrites the one and `index.lock` the others,
 * so any look at the worktree would start its rest again.
 */
function recorded(config: Config, record: string): number {
  return names(record).map(String).filter(name => name !== 'index').reduce((newest, name) => {
    const path = join(record, name);
    try {
      const info = lstat(config, path);
      return Math.max(newest, info.isDirectory() ? recorded(config, path) : info.mtimeMs);
    } catch (error) {
      if (missing(error)) return newest;
      throw error;
    }
  }, 0);
}

/** The whole case for removing `path` under `root`. Listing asks it, and so does removal. */
function judge(config: Config, path: string, root: string, checkout = false): Verdict {
  const none = { bytes: 0, newest: 0, identity: '' };
  const way = wayProblem(config, path, root) ?? (checkout ? null : activeRun(config, path));
  if (way) return { ...none, doubt: way };
  const info = lstat(config, path);
  if (info.uid !== process.getuid!()) return { ...none, doubt: 'it belongs to another user' };
  const found = survey(config, path, info.dev, checkout);
  if (checkout) found.newest = Math.max(found.newest, recorded(config, git(path, 'rev-parse', '--absolute-git-dir').trim()));
  const verdict = { bytes: found.bytes, newest: found.newest, identity: `${info.dev}:${info.ino}` };
  // A worktree's rest depends on its pull request, so its age is judged by the caller.
  if (!checkout && Date.now() - found.newest < IDLE_BEFORE_REMOVAL) return { ...verdict, skip: 'recent' };
  if (found.reasons.length) return { ...verdict, doubt: found.reasons.join(', ') };
  const use = processUse(config, path, checkout);
  return use ? { ...verdict, doubt: use } : verdict;
}

/**
 * The folder above `path` that only agents write in, or null. What is under one was made by no
 * person, so nothing there is ever a person's to see to.
 */
export function agentRoot(config: Config, path: string): string | null {
  const under = (root: string) => path !== root && within(path, root);
  const first = (root: string) => relative(root, path).split(sep)[0];
  const whole = [config.worktreeHome, config.sessions, ...scratchRoots(config), ...(config.extras ? [config.extras.logs] : [])].find(under);
  if (whole) return whole;
  const temp = [config.tmp, ...(config.extras?.sharedTmp ?? [])]
    .find(root => under(root) && (isAgentTempName(first(root)) || first(root).startsWith(QUARANTINE)));
  if (temp) return temp;
  return config.home && under(config.home) && isAgentWorktreeName(first(config.home)) ? config.home : null;
}

/** Puts a line about `path` where it belongs: with what is kept, or with what waits for a person. */
function report(config: Config, result: Plan, path: string, line: string) {
  (agentRoot(config, path) ? result.refused : result.needsHuman).push(line);
}

/** The entries of a folder that is safe to read, with names that are not UTF-8 reported. */
export function entries(config: Config, folder: string, result: Plan): string[] {
  try {
    const unsafe = parentProblem(config, folder);
    if (unsafe) {
      result.needsHuman.push(`${folder}: not read, ${unsafe}`);
      return [];
    }
    return names(folder).flatMap(name => {
      if (isUtf8(name)) return [name.toString('utf8')];
      report(config, result, join(folder, 'x'), `${folder}: holds a name that is not valid UTF-8 (${name.toString('hex')}), left alone`);
      return [];
    });
  } catch (error) {
    result.unreadable.push(`${folder}: ${message(error)}`);
    return [];
  }
}

export const scratchRoots = (config: Config) => [config.scratch, ...(config.oldScratch && config.oldScratch !== config.scratch ? [config.oldScratch] : [])];
const runsOf = (config: Config) => scratchRoots(config).map(scratch => join(scratch, 'verify-julia'));
const runsHolding = (config: Config, path: string) => runsOf(config).find(runs => within(path, runs)) ?? runsOf(config)[0];

function listTargets(config: Config, result: Plan) {
  for (const [runs, checkout] of runsOf(config).flatMap(runs => entries(config, runs, result).filter(isCheckoutName).map(checkout => [runs, checkout]))) {
    const folder = join(runs, checkout);
    for (const name of entries(config, folder, result)) {
      const path = join(folder, name);
      if (name.startsWith(QUARANTINE)) {
        const left = 'left over from a removal that did not finish';
        if (lstat(config, path).isDirectory()) mention(config, path, left, result);
        else report(config, result, path, `${path}: ${left}`);
      }
      if (!isRunName(name)) continue;
      try {
        const verdict = judge(config, path, runs);
        if (verdict.skip) continue;
        if (verdict.doubt) result.refused.push(`${path}: not removed, ${verdict.doubt}`);
        else result.targets.push({ path, bytes: verdict.bytes, age: age(Date.now() - verdict.newest), why: 'made again by the next test run' });
      } catch (error) {
        result.unreadable.push(`${path}: ${message(error)}`);
      }
    }
  }
}

const listTrees = (config: Config) => parseWorktrees(git(config.repo, 'worktree', 'list', '--porcelain', '-z'));

const UNDER_WAY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply'];

/** Every entry under `folder` that is not itself a folder, relative to it. */
function filesUnder(folder: string): string[] {
  if (!exists(folder)) return [];
  if (!lstatSync(folder).isDirectory()) return [''];
  return readdirSync(folder).flatMap(name => filesUnder(join(folder, name)).map(rest => (rest ? join(name, rest) : name)));
}

/**
 * Removing a worktree deletes git's own folder for it, and with it the last mention of some commits.
 * Those commits, or why the folder keeps the worktree whatever they are.
 */
export function ownRecord(own: string): string | { from: string; sha: string }[] {
  if (UNDER_WAY.some(name => exists(join(own, name)))) return 'a merge, rebase or bisect is half done';
  if (filesUnder(join(own, 'refs')).length || exists(join(own, 'reftable'))) return 'it has refs of its own';
  if (filesUnder(join(own, 'logs')).join() !== 'HEAD') return 'its HEAD reflog is missing, or it has other reflogs';
  const named: { from: string; sha: string }[] = [];
  const original = join(own, 'ORIG_HEAD');
  if (exists(original)) {
    const sha = readFileSync(original, 'utf8').trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) return 'its ORIG_HEAD cannot be read';
    named.push({ from: 'ORIG_HEAD', sha });
  }
  // What `git fetch` in this worktree last brought in, which may be named nowhere else.
  const fetched = join(own, 'FETCH_HEAD');
  for (const line of exists(fetched) ? readFileSync(fetched, 'utf8').split('\n').filter(Boolean) : []) {
    const sha = /^([0-9a-f]{40})\t/.exec(line)?.[1];
    if (!sha) return 'its FETCH_HEAD cannot be read';
    named.push({ from: 'FETCH_HEAD', sha });
  }
  for (const line of readFileSync(join(own, 'logs', 'HEAD'), 'utf8').split('\n').filter(Boolean)) {
    const shas = /^([0-9a-f]{40}) ([0-9a-f]{40}) /.exec(line);
    if (!shas) return 'its HEAD reflog cannot be read';
    named.push(...shas.slice(1).filter(sha => !/^0{40}$/.test(sha)).map(sha => ({ from: 'HEAD reflog', sha })));
  }
  return named;
}

/**
 * Whether GitHub has a commit: on its main, in a pull request, or at the tip of a branch. Nothing
 * local counts. "Not found" is a no, and any other failure is thrown on, which keeps the worktree.
 * Each commit is asked about once.
 */
export function githubProof(config: Config): (sha: string) => boolean {
  const known = new Map<string, boolean>();
  let tips: Set<unknown> | undefined;
  const ask = (path: string) => config.ask(`repos/${REPOSITORY}/${path}`);
  const branchTips = () => {
    const refs = ask('git/matching-refs/heads');
    if (!Array.isArray(refs)) throw new Error('GitHub did not list its branches');
    return new Set<unknown>(refs.map(ref => ref?.object?.sha));
  };
  const look = (sha: string) => {
    // One question answers for every tip.
    if ((tips ??= branchTips()).has(sha)) return true;
    const compared = ask(`compare/main...${sha}`) as { status?: unknown } | null;
    if (compared?.status === 'identical' || compared?.status === 'behind') return true;
    if (compared?.status !== 'ahead' && compared?.status !== 'diverged') return false;
    const pulls = ask(`commits/${sha}/pulls`);
    return Array.isArray(pulls) && pulls.some(pull => typeof pull?.number === 'number');
  };
  return sha => {
    let found = known.get(sha);
    if (found === undefined) {
      try {
        found = /^[0-9a-f]{40}$/.test(sha) && look(sha);
      } catch (error) {
        if (!notFound(error)) throw error;
        found = false;
      }
      known.set(sha, found);
    }
    return found;
  };
}

type Local = { why: string } | { why: null; named: { from: string; sha: string }[]; state: string; bytes: number; newest: number };

/**
 * A link called `node_modules` at the root, which `.gitignore`'s `node_modules/` does not match, so
 * git calls it untracked. Removing the link leaves what it points at.
 */
export function packagesLink(tree: string): string | null {
  const path = join(tree, 'node_modules');
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? path : null;
}

/** Whether a worktree holds an edit or a file that only it has. */
export function edited(tree: string): boolean {
  const link = packagesLink(tree) ? '?? node_modules' : null;
  return git(tree, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none')
    .split('\n').some(line => line && line !== link);
}

/**
 * Everything about a worktree that this machine decides. `state` is what it holds: two looks that
 * differ mean it changed between them.
 */
function localCheck(config: Config, tree: Worktree, trees: Worktree[]): Local {
  const common = (cwd: string) => realpathSync(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const why = (reason: string) => ({ why: reason });
  if (tree.path === trees[0].path) return why('main checkout');
  if (within(realpathSync(config.repo), tree.path)) return why('this command runs in it');
  const root = agentRoot(config, tree.path);
  if (!root) return why('it is outside the folders agents work in');
  if (common(tree.path) !== common(config.repo)) return why('it belongs to another repository');
  if (!config.origin.includes(git(tree.path, 'remote', 'get-url', 'origin').trim())) return why('origin is not this project on GitHub');
  if (tree.locked) return why('locked');
  if (edited(tree.path)) return why('uncommitted changes');
  const ignored = git(tree.path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z')
    .split('\0').filter(entry => entry && !isRebuildable(entry));
  if (ignored.length) return why(`ignored files would be lost: ${ignored.slice(0, 3).join(', ')}${ignored.length > 3 ? ` and ${ignored.length - 3} more` : ''}`);
  // Lower case marks assume-unchanged and S marks skip-worktree: status reports neither's edits.
  if (git(tree.path, 'ls-files', '-v', '-z').split('\0').some(line => /^([a-z]|S) /.test(line))) return why('files marked for git to ignore edits to');
  const named = ownRecord(git(tree.path, 'rev-parse', '--absolute-git-dir').trim());
  if (typeof named === 'string') return why(named);
  if (trees.some(other => other.path.startsWith(tree.path + sep))) return why('another worktree is inside it');
  const verdict = judge(config, tree.path, root, true);
  if (verdict.doubt) return why(verdict.doubt);
  return { why: null, named, state: JSON.stringify([tree.head, tree.branch, named, verdict.newest, verdict.identity]), bytes: verdict.bytes, newest: verdict.newest };
}

/** Whether a merged pull request ending at `prHead`, or GitHub's main, holds the commit `sha`. */
export function githubMerged(config: Config): (sha: string, prHead: string) => boolean {
  const holds = (base: string, sha: string, statuses: string[]) => {
    try {
      const compared = config.ask(`repos/${REPOSITORY}/compare/${base}...${sha}`) as { status?: unknown } | null;
      return statuses.includes(compared?.status as string);
    } catch (error) {
      if (!notFound(error)) throw error;
      return false;
    }
  };
  return (sha, prHead) => holds(sha, prHead, ['ahead', 'identical']) || holds('main', sha, ['behind', 'identical']);
}

const notFound = (error: unknown) => /HTTP (404|422)/.test(`${message(error)} ${(error as { stderr?: unknown }).stderr ?? ''}`);

/**
 * The whole case for a worktree: what this machine says, then its pull request, then its rest, so
 * that the reason given is the one that would still hold tomorrow.
 */
function decide(config: Config, tree: Worktree, trees: Worktree[], pulls: Pull[] | null, onGitHub: (sha: string) => boolean): Local {
  const local = localCheck(config, tree, trees);
  if (local.why !== null) return local;
  const why = (reason: string): Local => ({ why: reason });
  if (!pulls) return why('pull requests could not be read');
  if (tree.branch) {
    const unfinished = pullRefusal(tree, pulls, githubMerged(config));
    if (unfinished) return why(unfinished);
  } else {
    const open = pulls.find(pull => pull.state === 'OPEN' && pull.headRefOid === tree.head);
    if (open) return why(`PR #${open.number} is open`);
    if (!onGitHub(tree.head)) return why('GitHub does not show its commit on main, in a pull request or at a branch tip');
  }
  const rest = restFor(tree, pulls);
  if (rest.tooSoon) return why(rest.tooSoon);
  if (Date.now() - local.newest < rest.idle) return why(rest.recent);
  const lost = local.named.find(({ sha }) => !onGitHub(sha));
  return lost ? why(`its ${lost.from} names a commit GitHub does not show (${lost.sha.slice(0, 9)})`) : local;
}

/** One line for something that is not removed, with its size and age. */
export function mention(config: Config, path: string, what: string, result: Plan) {
  try {
    const info = lstat(config, path);
    if (!info.isDirectory() && !info.isFile()) return;
    const found = survey(config, path, info.dev);
    const idle = Date.now() - found.newest;
    const line = `${path}: ${what}, ${size(found.bytes)}, ${age(idle)}`;
    report(config, result, path, line);
    if (idle < OVERDUE_AFTER && !agentRoot(config, path)) result.fresh.push(line);
  } catch (error) {
    report(config, result, path, `${path}: ${what}, size and age unknown (${message(error)})`);
  }
}

function listWorktrees(config: Config, result: Plan): { trees: Worktree[]; pulls: Pull[] | null } {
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
  const onGitHub = githubProof(config);
  for (const tree of trees.slice(1)) {
    // Its folder is gone, so there is only git's record of it: `clean-server-scratch.ts` sees to that.
    if (tree.prunable && config.extras) continue;
    const what = `worktree (${tree.branch ?? 'detached'})`;
    try {
      // A name that is not valid UTF-8 arrives with this mark in place of its bytes.
      const found: Local = tree.path.includes('\uFFFD') ? { why: 'its path is not valid UTF-8' } : decide(config, tree, trees, pulls, onGitHub);
      if (found.why !== null) {
        mention(config, tree.path, `${what}, ${found.why}`, result);
      } else {
        result.targets.push({ path: tree.path, bytes: found.bytes, age: age(Date.now() - found.newest), why: `${tree.branch ? 'its PR is finished' : 'detached at a commit on GitHub'} and it holds nothing but what is made again`, worktree: tree, state: found.state });
      }
    } catch (error) {
      mention(config, tree.path, `${what}, could not be checked (${message(error)})`, result);
    }
  }
  return { trees, pulls };
}

function listReports(config: Config, result: Plan) {
  const { trees, pulls } = listWorktrees(config, result);
  const loose = (folder: string, what: string, wanted: (name: string) => boolean) => {
    for (const name of entries(config, folder, result).filter(wanted)) {
      const path = join(folder, name);
      if (!trees.some(tree => tree.path === path)) mention(config, path, what, result);
    }
  };
  if (config.extras) return listExtras(config, config.extras, trees, pulls, result);
  loose(config.worktreeHome, 'folder that is not a worktree', () => true);
  loose(config.sessions, 'session folder', name => isJuliaSession(name, config.sessionPrefixes));
  // verify-julia is cleaned above, and emulator-runs is the emulators' own record.
  for (const scratch of scratchRoots(config)) loose(scratch, 'scratch folder', name => name !== 'verify-julia' && name !== 'emulator-runs');
  loose(config.tmp, 'temp folder', name => name.startsWith('julia-'));
}

export function plan(config: Config): Plan {
  const result: Plan = { targets: [], needsHuman: [], fresh: [], unreadable: [], refused: [] };
  // A question GitHub did not answer keeps a thing, and is also something this run could not read.
  const asking: Config = { ...config, ask: path => {
    try {
      return config.ask(path);
    } catch (error) {
      if (!notFound(error)) result.unreadable.push(`GitHub did not answer ${path}: ${message(error)}`);
      throw error;
    }
  } };
  listTargets(asking, result);
  listReports(asking, result);
  return result;
}

/**
 * An entry is renamed aside before it is deleted. `rename` moves a symlink rather than following
 * it, so what was swapped in at the last moment is seen, moved back and left.
 */
export function removeAside(config: Config, path: string, identity: string): string | null {
  const rename = config.rename ?? renameSync;
  const aside = join(dirname(path), `${QUARANTINE}${randomBytes(8).toString('hex')}`);
  rename(path, aside);
  try {
    const info = lstat(config, aside);
    if (!(info.isDirectory() || info.isFile()) || info.uid !== process.getuid!() || `${info.dev}:${info.ino}` !== identity) {
      if (exists(path)) return `it was replaced while being checked; what was moved aside is at ${aside}`;
      renameSync(aside, path);
      return 'it was replaced while being checked';
    }
    rmSync(aside, { recursive: true });
  } catch (error) {
    return `only partly removed, what is left is at ${aside} (${message(error)})`;
  }
  return null;
}

function remove(config: Config, path: string): string | null {
  const verdict = judge(config, path, runsHolding(config, path));
  if (verdict.skip) return 'it changed since it was listed';
  if (verdict.doubt) return verdict.doubt;
  return removeAside(config, path, verdict.identity);
}

/**
 * GitHub is asked first, which takes a while. Then the worktree is looked at again, and it goes
 * only if it is still what was listed, with `git worktree remove` next.
 */
function removeWorktree(config: Config, planned: Worktree, state: string): string | null {
  const find = () => {
    const trees = listTrees(config);
    const tree = trees.find(candidate => candidate.path === planned.path);
    return tree && tree.head === planned.head && tree.branch === planned.branch ? { tree, trees } : null;
  };
  const before = find();
  if (!before) return 'its commit or branch changed';
  const first = decide(config, before.tree, before.trees, config.pulls(), githubProof(config));
  if (first.why !== null) return first.why;
  const now = find();
  if (!now) return 'its commit or branch changed';
  const { tree, trees } = now;
  const last = localCheck(config, tree, trees);
  if (last.why !== null) return last.why;
  if (last.state !== state) return 'it changed since it was listed';
  if (!lstat(config, tree.path).isDirectory() || realpathSync(tree.path) !== tree.path) return 'it was replaced while being checked';
  const link = packagesLink(tree.path);
  if (link) unlinkSync(link);
  // Never --force: git's own refusal of a changed worktree is the last guard.
  git(trees[0].path, 'worktree', 'remove', '--', tree.path);
  // `rmdir` refuses a folder with anything in it.
  if (names(dirname(tree.path)).some(name => name.toString() === basename(tree.path))) rmdirSync(tree.path);
  return null;
}

/**
 * `removed` is what went; a target that stayed is in `refused`, with why. `failed` holds those
 * that stayed because removing them went wrong, not because they were refused.
 */
export function apply(config: Config, planned: Plan): Plan & { removed: Target[]; failed: string[] } {
  const failed: string[] = [];
  // Every target is something an agent left, so one that stays is kept, not a person's to see to.
  const refused = [...planned.refused];
  const removed: Target[] = [];
  for (const target of planned.targets) {
    const { path, worktree, state } = target;
    try {
      const why = target.remove ? target.remove() : worktree ? removeWorktree(config, worktree, state!) : remove(config, path);
      if (!why) removed.push(target);
      if (why) refused.push(`${path}: not removed, ${why}`);
      if (why?.startsWith('only partly removed')) failed.push(`${path}: ${why}`);
      else if (runsOf(config).includes(dirname(dirname(path))) && !parentProblem(config, dirname(path))) {
        // A checkout's folder, once its last run is gone. `rmdir` refuses one with anything in it.
        if (!names(dirname(path)).length) rmdirSync(dirname(path));
      }
    } catch (error) {
      refused.push(`${path}: could not remove, ${message(error)}`);
      failed.push(`${path}: could not remove, ${message(error)}`);
    }
  }
  return { ...planned, refused, removed, failed };
}
