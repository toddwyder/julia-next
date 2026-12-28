// What `pnpm clean-server` removes besides verify-julia runs and whole worktrees. Each rule asks the
// same questions as those before anything goes: a plain way down to it, ours, old enough, no git
// checkout inside, and no process using it.
//
//   installed packages and .next   of a worktree whose pull request is merged or closed, at once
//   temp folders   in /tmp and the shared temp folder, after 1 day, only a `julia-` folder holding
//                    the marker of `julia-tmp.ts`: a name alone shows nothing
//   Claude session folders of Julia's checkouts, after 1 day
//   scratch folders   after 3 days, only one with the marker, in a folder named `julia-scratch`
//   T3 provider logs of julia-next threads   after 7 days (`t3-threads.ts` says whose a log is)
//   git's record of a worktree whose folder is gone
//   `pnpm store prune`, once a week
import { readFileSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { age, encodePath, isDedicatedScratch, isJuliaSession, isRebuildable, parseWorktrees, pullRefusal, within, type Pull, type Worktree } from './clean-server-plan.ts';
import {
  branchGone, entries, git, githubProof, holdings, lstat, mention, message, missing, names, ownRecord, parentProblem, processUse,
  failedToLook, QUARANTINE, removeAside, scratchRoots, survey, wayProblem, type Config, type Holdings, type Plan,
} from './clean-server-run.ts';
import { DISPOSABLE } from './julia-tmp.ts';
import { openFolders } from './open-folders.ts';
import { logOwners } from './t3-threads.ts';

const HOUR = 3_600_000;
export const TEMP_IDLE = 24 * HOUR;
export const SCRATCH_IDLE = 72 * HOUR;
export const LOG_IDLE = 7 * 24 * HOUR;
export const PRUNE_EVERY = 7 * 24 * HOUR;

export type Extras = {
  /** Temp folders besides `tmp`. */
  sharedTmp: string[];
  /** T3's provider logs, and the database that says which project each one's thread is in. */
  logs: string;
  t3State: string;
  /** The session this runs in, whose folder stays. */
  session?: string;
  store: {
    /** Folders that each have their own pnpm store. */
    folders: string[];
    lastPruned: () => number | undefined;
    pruned: (at: number) => void;
    prune: (folder: string) => void;
  };
};

/** Temp names looked at. One still needs the marker to go. */
export const isTempName = (name: string) => name.startsWith('julia-');

/** Scratch folders that another project made. */
export const isOthersScratch = (name: string) => /moneypenny|^mon-?\d/i.test(name);

/** Folders of the tests that shut a folder on purpose, which a killed run can leave shut. */
export const isShutByTests = (name: string) => /^(backup-unit|sealed|hang)-/.test(name);

/** Whether a folder at or under `path` cannot be listed. */
function holdsShut(path: string): boolean {
  try {
    return readdirSync(path, { withFileTypes: true }).some(entry => entry.isDirectory() && holdsShut(join(path, entry.name)));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EACCES';
  }
}

/** Whether a command line is pnpm changing what is installed, during which the store must stay. */
export function isInstalling(command: string): boolean {
  const args = command.split('\0');
  const at = args.findIndex(arg => /(^|\/)pnpm(\.c?js)?$/.test(arg));
  return at >= 0 && args.slice(at + 1).some(arg => /^(install|i|add|update|up|fetch|dlx|create)$/.test(arg));
}

const UNMARKED = 'nothing shows Julia made it to be thrown away';

/** Whether this is a folder holding the marker: the only evidence that all in it may go. */
function marked(config: Config, path: string): boolean {
  try {
    return lstat(config, path).isDirectory() && lstat(config, join(path, DISPOSABLE)).isFile();
  } catch (error) {
    if (missing(error) || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Offers a folder that has the marker, and only mentions one that has not. */
function offerMarked(config: Config, result: Plan, processes: Holdings, candidate: Omit<Candidate, 'refuse'>) {
  const { path, what } = candidate;
  try {
    if (!marked(config, path)) return mention(config, path, `${what}, ${UNMARKED}`, result);
  } catch (error) {
    return couldNotCheck(config, result, path, what, error);
  }
  offer(config, result, processes, { ...candidate, refuse: () => (marked(config, path) ? null : UNMARKED) });
}

/** Something that cannot be read cannot be cleaned, which is a failed clean and not a thing to decide. */
function couldNotCheck(config: Config, result: Plan, path: string, what: string, error: unknown) {
  if (failedToLook(error)) result.unreadable.push(`${path}: ${what} is kept, it could not be read (${message(error)})`);
  else mention(config, path, `${what}, could not be checked (${message(error)})`, result);
}

/** A file sitting directly in a cleanup folder: the folder is the whole way down to it. */
function fileProblem(config: Config, path: string, root: string): string | null {
  const unsafe = parentProblem(config, root);
  if (unsafe) return `the cleanup folder: ${unsafe}`;
  return (config.mounts?.() ?? []).includes(path) ? 'something is mounted there' : null;
}

type Look = { skip: true } | { skip?: false; doubt?: string; bytes: number; newest: number; identity: string };

/** The whole case for removing `path` under `root`. Listing asks it, and so does removal. */
function judge(config: Config, path: string, root: string, idle: number, processes: Holdings, unused?: () => string | null): Look {
  const none = { bytes: 0, newest: 0, identity: '' };
  // The way down to a file is the way down to the folder that holds it.
  const info = lstat(config, path);
  const folder = info.isDirectory() ? path : dirname(path);
  const way = folder === root ? fileProblem(config, path, root) : wayProblem(config, folder, root);
  if (way) return { ...none, doubt: way };
  if (!info.isDirectory() && !info.isFile()) return { ...none, doubt: 'it is not a file or a folder' };
  if (info.uid !== process.getuid!()) return { ...none, doubt: 'it belongs to another user' };
  const found = survey(config, path, info.dev);
  const verdict = { bytes: found.bytes, newest: found.newest, identity: `${info.dev}:${info.ino}` };
  if (Date.now() - found.newest < idle) return { skip: true };
  if (found.reasons.length) return { ...verdict, doubt: found.reasons.join(', ') };
  const use = unused?.() ?? processUse(config, path, true, processes);
  return use ? { ...verdict, doubt: use } : verdict;
}

type Candidate = {
  path: string;
  root: string;
  idle: number;
  what: string;
  why: string;
  /** A reason of the rule's own to keep it: something live, which is nothing for a person to see to. */
  refuse?: (processes: Holdings) => string | null;
};

/** Lists one candidate: a target if nothing keeps it, a line for a person if something does. */
function offer(config: Config, result: Plan, processes: Holdings, { path, root, idle, what, why, refuse }: Candidate) {
  try {
    let live: string | null = null;
    const verdict = judge(config, path, root, idle, processes, () => (live = refuse?.(processes) ?? null));
    if (verdict.skip) return;
    if (live) return void result.refused.push(`${path}: kept, ${live}`);
    if (verdict.doubt) return mention(config, path, `${what}, ${verdict.doubt}`, result);
    result.targets.push({
      path, bytes: verdict.bytes, age: age(Date.now() - verdict.newest), why,
      remove: () => {
        const fresh = holdings(config);
        const last = judge(config, path, root, idle, fresh, () => refuse?.(fresh) ?? null);
        if (last.skip) return 'it changed since it was listed';
        return last.doubt ?? removeAside(config, path, last.identity);
      },
    });
  } catch (error) {
    if (!missing(error)) couldNotCheck(config, result, path, what, error);
  }
}

/** The entries of `folder` that are wanted, with what an unfinished removal left reported. */
function candidates(config: Config, folder: string, result: Plan, wanted: (name: string) => boolean): string[] {
  return entries(config, folder, result).filter(name => {
    if (name.startsWith(QUARANTINE)) mention(config, join(folder, name), 'left over from a removal that did not finish', result);
    return wanted(name);
  });
}

function listTemp(config: Config, extras: Extras, result: Plan, processes: Holdings) {
  for (const root of [config.tmp, ...extras.sharedTmp]) {
    for (const name of candidates(config, root, result, isTempName)) {
      const path = join(root, name);
      // Another user's is theirs to clean, and nothing a person here has to read about.
      try {
        if (lstat(config, path).uid !== process.getuid!()) continue;
      } catch {
        continue;
      }
      offerMarked(config, result, processes, { path, root, idle: TEMP_IDLE, what: 'temp', why: 'temp, a day old and unused' });
    }
  }
}

/** Whether the checkout a session folder is named after is `folder` or one above it. */
function inCheckout(folder: string, project: string): boolean {
  for (let at = folder; at !== dirname(at); at = dirname(at)) if (encodePath(at) === project) return true;
  return false;
}

/** A process working anywhere in the checkout a session folder is named after, or naming the session. */
function sessionRunning(processes: Holdings, project: string, session: string): string | null {
  const live = processes.processes.find(({ held, command, environment }) =>
    command.includes(session) || environment.includes(session) ||
    held.some(([why, open]) => why === 'its working folder is inside' && open !== undefined && inCheckout(open, project)));
  return live ? `its session may be running (pid ${live.pid})` : null;
}

function listSessions(config: Config, extras: Extras, trees: Worktree[], result: Plan, processes: Holdings) {
  const main = trees[0] && encodePath(trees[0].path);
  // The main checkout by its whole name only: a longer one may be a folder beside it.
  const julia = (name: string) => name === main || (isJuliaSession(name, config.sessionPrefixes) && !/julia-scratch-mon-?\d/i.test(name));
  const here = encodePath(config.repo);
  for (const project of candidates(config, config.sessions, result, julia)) {
    const folder = join(config.sessions, project);
    for (const session of candidates(config, folder, result, name => !name.startsWith(QUARANTINE))) {
      offer(config, result, processes, {
        path: join(folder, session), root: config.sessions, idle: TEMP_IDLE, what: 'session folder', why: 'session scratch, a day old and unused',
        refuse: now => session === extras.session || project === here ? 'it is the current session' : sessionRunning(now, project, session),
      });
    }
  }
}

function listScratch(config: Config, result: Plan, processes: Holdings) {
  // verify-julia is cleaned by its own rule, and emulator-runs is the emulators' own record.
  const ownRules = (name: string) => name === 'verify-julia' || name === 'emulator-runs' || name === '.pnpm-store';
  for (const root of scratchRoots(config)) {
    if (!isDedicatedScratch(root)) {
      result.needsHuman.push(`${root}: scratch is not cleaned here, only a folder named julia-scratch is Julia's alone`);
      continue;
    }
    for (const name of candidates(config, root, result, name => !ownRules(name) && !name.startsWith(QUARANTINE))) {
      const path = join(root, name);
      let info;
      try {
        info = lstat(config, path);
      } catch {
        continue;
      }
      if (!info.isDirectory()) continue;
      if (isOthersScratch(name)) {
        mention(config, path, 'scratch folder, another project\'s', result);
        continue;
      }
      if (isShutByTests(name) && info.uid === process.getuid!() && holdsShut(path)) {
        offerSealed(config, result, processes, path, root);
        continue;
      }
      offerMarked(config, result, processes, { path, root, idle: SCRATCH_IDLE, what: 'scratch folder', why: 'scratch, 3 days old and unused' });
    }
  }
}

/** It cannot be read until it is opened again, which only `--apply` does, so listing goes by its own date. */
function offerSealed(config: Config, result: Plan, processes: Holdings, path: string, root: string) {
  const idle = Date.now() - lstat(config, path).mtimeMs;
  if (idle < SCRATCH_IDLE) return;
  const way = wayProblem(config, path, root) ?? (marked(config, path) ? null : UNMARKED) ?? processUse(config, path, true, processes);
  if (way) {
    result.needsHuman.push(`${path}: scratch folder, ${way}`);
    return;
  }
  result.targets.push({
    path, bytes: 0, age: age(idle), why: 'left unreadable by a killed test run; opened, then removed',
    remove: () => {
      const info = lstat(config, path);
      if (!info.isDirectory() || info.uid !== process.getuid!()) return 'it was replaced while being checked';
      openFolders(path);
      const last = judge(config, path, root, SCRATCH_IDLE, holdings(config));
      if (last.skip) return 'it changed since it was listed';
      return last.doubt ?? removeAside(config, path, last.identity);
    },
  });
}

/** Only the logs of threads in this project. One whose thread cannot be told is not Julia's. */
function listLogs(config: Config, extras: Extras, trees: Worktree[], result: Plan, processes: Holdings) {
  // Whose a file is also says whether it is a log: `logOwners` names no thread for any other file.
  const logs = candidates(config, extras.logs, result, () => true);
  if (!logs.length) return;
  let owner: (name: string) => string | undefined;
  try {
    owner = logOwners(extras.t3State);
  } catch (error) {
    result.unreadable.push(`T3's threads, so no provider log is removed: ${message(error)}`);
    return;
  }
  const julia = (root: string | undefined) => root !== undefined && (root === trees[0]?.path || within(root, config.worktreeHome));
  for (const name of logs.filter(name => julia(owner(name)))) {
    offer(config, result, processes, { path: join(extras.logs, name), root: extras.logs, idle: LOG_IDLE, what: 'provider log', why: 'julia-next provider log, over 7 days old' });
  }
}

/**
 * Why the builds of a worktree stay, or null. It takes a merged or closed pull request ending at the
 * commit checked out, so nothing there is unpushed or still under review.
 */
function buildsKept(config: Config, tree: Worktree, pulls: Pull[], processes: Holdings): string | null {
  if (within(config.repo, tree.path)) return 'this command runs in it';
  if (tree.locked) return 'locked';
  const open = pulls.find(pull => pull.state === 'OPEN' && (pull.headRefOid === tree.head || (tree.branch !== undefined && pull.headRefName === tree.branch)));
  if (open) return `PR #${open.number} is open`;
  const finished = tree.branch
    ? pullRefusal(tree, pulls)
    : pulls.some(pull => pull.state !== 'OPEN' && !pull.isCrossRepository && pull.headRefOid === tree.head) ? null : 'no merged or closed PR ends at its commit';
  const gone = finished ?? branchGone(config, tree, pulls);
  if (gone) return gone;
  if (git(tree.path, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none').trim()) return 'uncommitted changes';
  return processUse(config, tree.path, true, processes);
}

const BUILDS = ['node_modules', '.next'];

function listBuilds(config: Config, trees: Worktree[], pulls: Pull[], result: Plan, processes: Holdings) {
  const going = new Set(result.targets.map(target => target.path));
  for (const tree of trees.slice(1)) {
    if (tree.prunable || going.has(tree.path) || tree.path === config.worktreeHome || !within(tree.path, config.worktreeHome)) continue;
    try {
      const present = BUILDS.filter(name => statSync(join(tree.path, name), { throwIfNoEntry: false }));
      if (!present.length) continue;
      const kept = buildsKept(config, tree, pulls, processes);
      if (kept) {
        for (const name of present) result.refused.push(`${join(tree.path, name)}: kept, ${kept}`);
        continue;
      }
      for (const name of present) offerBuild(config, result, tree, name);
    } catch (error) {
      if (failedToLook(error)) result.unreadable.push(`${tree.path}: builds kept, ${message(error)}`);
      else result.refused.push(`${tree.path}: builds kept, could not be checked (${message(error)})`);
    }
  }
}

/** The worktree as git has it now, or null if its commit or branch is not what was listed. */
function stillAt(config: Config, listed: Worktree): Worktree | null {
  const now = parseWorktrees(git(config.repo, 'worktree', 'list', '--porcelain', '-z')).find(tree => tree.path === listed.path);
  return now && now.head === listed.head && now.branch === listed.branch ? now : null;
}

/** A real folder that git ignores, holding no checkout: anything else is not a build. */
function judgeBuild(config: Config, tree: Worktree, name: string) {
  const path = join(tree.path, name);
  const way = wayProblem(config, path, config.worktreeHome);
  if (way) return { doubt: way };
  const info = lstat(config, path);
  if (info.uid !== process.getuid!()) return { doubt: 'it belongs to another user' };
  if (!isRebuildable(`${name}/`) || git(tree.path, 'ls-files', '--', name).trim()) return { doubt: 'git tracks files in it' };
  const found = survey(config, path, info.dev);
  if (found.reasons.length) return { doubt: found.reasons.join(', ') };
  return { bytes: found.bytes, newest: found.newest, identity: `${info.dev}:${info.ino}` };
}

function offerBuild(config: Config, result: Plan, tree: Worktree, name: string) {
  const path = join(tree.path, name);
  const listed = judgeBuild(config, tree, name);
  if (listed.doubt !== undefined) {
    result.refused.push(`${path}: kept, ${listed.doubt}`);
    return;
  }
  result.targets.push({
    path, bytes: listed.bytes!, age: age(Date.now() - listed.newest!), why: 'rebuilt by pnpm install; its PR is finished',
    remove: () => {
      const now = stillAt(config, tree);
      if (!now) return 'its commit or branch changed';
      const kept = buildsKept(config, now, config.pulls(), holdings(config));
      if (kept) return kept;
      const last = judgeBuild(config, tree, name);
      if (last.doubt !== undefined) return last.doubt;
      // The worktree's own 2 days of rest must not start again because its builds went.
      const before = statSync(tree.path);
      const why = removeAside(config, path, last.identity!);
      utimesSync(tree.path, before.atimeMs / 1000, before.mtimeMs / 1000);
      return why;
    },
  });
}

/** Git's folder for a worktree whose own folder is gone. */
function recordOf(config: Config, path: string): string | null {
  const common = git(config.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim();
  for (const name of names(join(common, 'worktrees')).map(String)) {
    const record = join(common, 'worktrees', name);
    try {
      if (readFileSync(join(record, 'gitdir'), 'utf8').trim() === join(path, '.git')) return record;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return null;
}

/** Why git's record of a vanished worktree stays, or null. */
function entryKept(config: Config, tree: Worktree, pulls: Pull[] | null): string | null {
  if (tree.locked) return 'locked';
  if (!pulls) return 'pull requests could not be read';
  const open = pulls.find(pull => pull.state === 'OPEN' && (pull.headRefOid === tree.head || (tree.branch !== undefined && pull.headRefName === tree.branch)));
  if (open) return `PR #${open.number} is open`;
  if (statSync(tree.path, { throwIfNoEntry: false })) return 'its folder is there';
  const record = recordOf(config, tree.path);
  if (!record) return "git's record of it was not found";
  const named = ownRecord(record);
  if (typeof named === 'string') return named;
  // The folder is gone, but what was staged in it is still in git's index there, and nowhere else.
  if (git(config.repo, '--git-dir', record, 'diff-index', '--cached', '--name-only', tree.head).trim()) return 'it has staged changes';
  const onGitHub = githubProof(config);
  const lost = [{ from: 'HEAD', sha: tree.head }, ...named].find(({ sha }) => !onGitHub(sha));
  return lost ? `its ${lost.from} names a commit GitHub does not show (${lost.sha.slice(0, 9)})` : null;
}

function listEntries(config: Config, trees: Worktree[], pulls: Pull[] | null, result: Plan) {
  for (const tree of trees.slice(1).filter(tree => tree.prunable)) {
    try {
      const kept = entryKept(config, tree, pulls);
      if (kept) {
        result.needsHuman.push(`${tree.path}: worktree entry with no folder, ${kept}`);
        continue;
      }
      result.targets.push({
        path: tree.path, bytes: 0, age: 'folder gone', why: "git's record of a worktree that is gone",
        remove: () => {
          const fresh = stillAt(config, tree);
          if (!fresh) return 'its commit or branch changed';
          const kept = entryKept(config, fresh, config.pulls());
          if (kept) return kept;
          git(trees[0].path, 'worktree', 'remove', '--', tree.path);
          return null;
        },
      });
    } catch (error) {
      if (failedToLook(error)) result.unreadable.push(`${tree.path}: worktree entry with no folder is kept, ${message(error)}`);
      else result.needsHuman.push(`${tree.path}: worktree entry with no folder, could not be checked (${message(error)})`);
    }
  }
}

function listPrune(config: Config, { store }: Extras, result: Plan) {
  const installing = (processes: Holdings) => processes.processes.some(({ command }) => isInstalling(command));
  const last = store.lastPruned();
  if (last !== undefined && Date.now() - last < PRUNE_EVERY) return;
  result.targets.push({
    path: 'pnpm store', bytes: 0, age: last === undefined ? 'never pruned' : `pruned ${age(Date.now() - last)}`.replace(' old', ' ago'), why: 'weekly `pnpm store prune`',
    remove: () => {
      if (installing(holdings(config))) return 'skipped, pnpm is installing somewhere; it is tried again next run';
      for (const folder of store.folders) if (statSync(folder, { throwIfNoEntry: false })) store.prune(folder);
      store.pruned(Date.now());
      return null;
    },
  });
}

export function listExtras(config: Config, extras: Extras, trees: Worktree[], pulls: Pull[] | null, result: Plan) {
  const processes = holdings(config);
  listEntries(config, trees, pulls, result);
  if (pulls) listBuilds(config, trees, pulls, result, processes);
  listTemp(config, extras, result, processes);
  listSessions(config, extras, trees, result, processes);
  listScratch(config, result, processes);
  listLogs(config, extras, trees, result, processes);
  listPrune(config, extras, result);
}
