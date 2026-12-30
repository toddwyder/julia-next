// What `pnpm clean-server` removes besides verify-julia runs and whole worktrees. Each rule asks the
// same questions as those before anything goes: a plain way down to it, ours, old enough, no git
// checkout inside, and no process using it.
//
//   installed packages and .next   of a worktree whose pull request is merged or closed, at once
//   temp   `julia-*` and `jul<n>-review.*` folders in /tmp and the shared temp folder, after 3
//                    days; after 1 day one holding the marker of `julia-tmp.ts`. Never a loose file
//   Claude session folders of Julia's checkouts, after 1 day, unless it is the current session, a
//                    process names or uses it, or a Claude session in its checkout does not say
//                    which folder is its
//   scratch   all that is in the two standard `julia-scratch` folders, after 3 days, except
//                    `removed-worktree-patches`. In any other scratch folder, only a marked folder
//                    For the 3 days, both the newest file and the folder itself must be that old, so
//                    that a copy which keeps old file times is not taken for old
//   orphaned folders in the worktree folder that git no longer knows as worktrees, after 3 days
//                    A git checkout or repository in any of these goes only after 3 days, and only
//                    if this project's repository or GitHub has every commit it names. Uncommitted
//                    edits there go with it
//   test leftovers   `sealed-*`, `cs-test-*` and test-run folders in the two standard ones, 1 hour
//                    after they were made and last changed, even shut ones. Not while the run that
//                    made one lives, and never one holding a git checkout or repository
//   T3 provider logs of julia-next threads   after 7 days (`t3-threads.ts` says whose a log is)
//   git's record of a worktree whose folder is gone
//   `pnpm store prune`, once a week
import { lstatSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { AGENT_IDLE, age, encodePath, isAgentTempName, isJuliaSession, isRebuildable, parseWorktrees, pullRefusal, within, type Pull, type Worktree } from './clean-server-plan.ts';
import {
  agentRoot, born, edited, entries, git, githubMerged, githubProof, GIT_REASONS, holdings, lstat, mention, message, missing, names, ownRecord, parentProblem, processUse,
  QUARANTINE, removeAside, scratchRoots, survey, wayProblem, type Config, type Holdings, type Plan,
} from './clean-server-run.ts';
import { DISPOSABLE, TEST_OWNER } from './julia-tmp.ts';
import { openFolders, shutFolders, type Opened } from './open-folders.ts';
import { logOwners } from './t3-threads.ts';

const HOUR = 3_600_000;
export const TEMP_IDLE = 24 * HOUR;
export const SCRATCH_IDLE = 72 * HOUR;
export const LEFTOVER_IDLE = HOUR;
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

/** Whether a command line is pnpm changing what is installed, during which the store must stay. */
export function isInstalling(command: string): boolean {
  const args = command.split('\0');
  const at = args.findIndex(arg => /(^|\/)pnpm(\.c?js)?$/.test(arg));
  return at >= 0 && args.slice(at + 1).some(arg => /^(install|i|add|update|up|fetch|dlx|create)$/.test(arg));
}

const UNMARKED = 'nothing shows Julia made it to be thrown away';

/** Whether this is a folder holding the marker: its maker said all in it may go. */
function marked(config: Config, path: string): boolean {
  try {
    return lstat(config, path).isDirectory() && lstat(config, join(path, DISPOSABLE)).isFile();
  } catch {
    return false;
  }
}

/** What an agent left: sooner with the marker, and without it after `AGENT_IDLE`. */
function offerLeft(config: Config, result: Plan, processes: Holdings, { idle, ...candidate }: Omit<Candidate, 'why' | 'agent' | 'refuse'>) {
  const hasMarker = marked(config, candidate.path);
  offer(config, result, processes, {
    ...candidate, agent: true, copied: !hasMarker, idle: hasMarker ? idle : AGENT_IDLE,
    why: `${candidate.what}, ${hasMarker ? 'marked to be thrown away and' : '3 days old and'} unused`,
    refuse: () => (hasMarker && !marked(config, candidate.path) ? UNMARKED : null),
  });
}

/** Whether a commit is safe without the copy being looked at: the project's own repository or GitHub has it. */
function heldElsewhere(config: Config): (sha: string) => boolean {
  const onGitHub = githubProof(config);
  return sha => {
    try {
      // A clone brings the project's tags along, some of which were never pushed.
      if (git(config.repo, 'for-each-ref', '--count=1', `--contains=${sha}`, 'refs/heads', 'refs/tags', 'refs/remotes').trim()) return true;
    } catch {
      // The project's repository does not have the commit.
    }
    return onGitHub(sha);
  };
}

/**
 * Why the git checkout or repository at `folder` holds a commit nothing else keeps, or null.
 * One whose git folder is gone is an orphaned worktree, which holds no commit of its own.
 */
function unpushed(folder: string, held: (sha: string) => boolean): string | null {
  const dot = lstatSync(join(folder, '.git'), { throwIfNoEntry: false });
  if (dot?.isFile()) {
    const to = /^gitdir: (.+)$/m.exec(readFileSync(join(folder, '.git'), 'utf8'))?.[1];
    if (!to) return 'it holds a .git file that cannot be read';
    return statSync(resolve(folder, to), { throwIfNoEntry: false }) ? 'it holds a worktree git still knows' : null;
  }
  if (dot && !dot.isDirectory()) return 'it holds a .git that is not a folder';
  const run = (...args: string[]) => git(folder, `--git-dir=${dot ? join(folder, '.git') : folder}`, ...args).split('\n').filter(Boolean);
  const commits = new Set([
    ...run('for-each-ref', '--format=%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)', 'refs'),
    ...run('rev-list', '--no-walk', '--ignore-missing', 'HEAD'),
    ...run('rev-list', '--walk-reflogs', '--ignore-missing', 'HEAD', 'refs/stash'),
  ]);
  const lost = [...commits].find(sha => !held(sha));
  return lost ? `it holds a git checkout with a commit only it has (${lost.slice(0, 9)})` : null;
}

/** A file sitting directly in a cleanup folder: the folder is the whole way down to it. */
function fileProblem(config: Config, path: string, root: string): string | null {
  const unsafe = parentProblem(config, root);
  if (unsafe) return `the cleanup folder: ${unsafe}`;
  return (config.mounts?.() ?? []).includes(path) ? 'something is mounted there' : null;
}

type Look = { skip: true } | { skip?: false; doubt?: string; bytes: number; newest: number; identity: string };

/** The whole case for removing `path` under `root`. Listing asks it, and so does removal. */
function judge(config: Config, { path, root, idle, agent, copied }: Candidate, processes: Holdings, unused?: () => string | null): Look {
  const none = { bytes: 0, newest: 0, identity: '' };
  // The way down to a file is the way down to the folder that holds it.
  const info = lstat(config, path);
  const folder = info.isDirectory() ? path : dirname(path);
  const way = folder === root ? fileProblem(config, path, root) : wayProblem(config, folder, root);
  if (way) return { ...none, doubt: way };
  if (!info.isDirectory() && !info.isFile()) return { ...none, doubt: 'it is not a file or a folder' };
  if (info.uid !== process.getuid!()) return { ...none, doubt: 'it belongs to another user' };
  const found = survey(config, path, info.dev);
  const checkout = agent && found.repos.length > 0;
  const newest = copied || checkout ? Math.max(found.newest, born(config, path)) : found.newest;
  const verdict = { bytes: found.bytes, newest, identity: `${info.dev}:${info.ino}` };
  if (Date.now() - newest < (checkout ? Math.max(idle, AGENT_IDLE) : idle)) return { skip: true };
  let reasons = found.reasons;
  if (checkout) {
    const held = heldElsewhere(config);
    const lost = found.repos.map(repo => unpushed(repo, held)).find(Boolean);
    reasons = [...reasons.filter(reason => !GIT_REASONS.includes(reason)), ...(lost ? [lost] : [])];
  }
  if (reasons.length) return { ...verdict, doubt: reasons.join(', ') };
  const use = unused?.() ?? processUse(config, path, true, processes);
  return use ? { ...verdict, doubt: use } : verdict;
}

type Candidate = {
  path: string;
  root: string;
  idle: number;
  what: string;
  why: string;
  /** Left by an agent: a git checkout in it goes if GitHub has all its commits. */
  agent?: boolean;
  /** The folder itself must be as old as `idle` too: a copy keeps the times of its files. */
  copied?: boolean;
  /** A reason of the rule's own to keep it: something live, which is nothing for a person to see to. */
  refuse?: (processes: Holdings) => string | null;
};

/** Lists one candidate: a target if nothing keeps it, a line for a person if something does. */
function offer(config: Config, result: Plan, processes: Holdings, candidate: Candidate) {
  const { path, what, why, refuse } = candidate;
  try {
    let live: string | null = null;
    const verdict = judge(config, candidate, processes, () => (live = refuse?.(processes) ?? null));
    if (verdict.skip) return;
    if (live) return void result.refused.push(`${path}: kept, ${live}`);
    if (verdict.doubt) return mention(config, path, `${what}, ${verdict.doubt}`, result);
    result.targets.push({
      path, bytes: verdict.bytes, age: age(Date.now() - verdict.newest), why,
      remove: () => {
        const fresh = holdings(config);
        const last = judge(config, candidate, fresh, () => refuse?.(fresh) ?? null);
        if (last.skip) return 'it changed since it was listed';
        return last.doubt ?? removeAside(config, path, last.identity);
      },
    });
  } catch (error) {
    if (!missing(error)) mention(config, path, `${what}, could not be checked (${message(error)})`, result);
  }
}

/** The entries of `folder` that are wanted, with what an unfinished removal left reported. */
function candidates(config: Config, folder: string, result: Plan, wanted: (name: string) => boolean): string[] {
  return entries(config, folder, result).filter(name => {
    if (name.startsWith(QUARANTINE)) mention(config, join(folder, name), 'left over from a removal that did not finish', result);
    return wanted(name);
  });
}

function listTemp(config: Config, extras: Extras, trees: Worktree[], result: Plan, processes: Holdings) {
  for (const root of [config.tmp, ...extras.sharedTmp]) {
    for (const name of entries(config, root, result).filter(name => isAgentTempName(name) || name.startsWith(QUARANTINE))) {
      const path = join(root, name);
      // A worktree has its own rule.
      if (trees.some(tree => tree.path === path)) continue;
      // Another user's is theirs to clean, and nothing a person here has to read about.
      try {
        if (lstat(config, path).uid !== process.getuid!()) continue;
      } catch {
        continue;
      }
      // Only a folder goes: a loose file may be something saved there on purpose.
      if (!isAgentTempName(name) || !lstat(config, path).isDirectory()) mention(config, path, 'temp, not one of the folders that are removed', result);
      else offerLeft(config, result, processes, { path, root, idle: TEMP_IDLE, what: 'temp' });
    }
  }
}

/** Folders in the worktree folder that git does not know as worktrees: what a removal left. */
function listOrphans(config: Config, trees: Worktree[], result: Plan, processes: Holdings) {
  // Without git's list, every worktree would look like one.
  if (!trees.length) return;
  for (const name of entries(config, config.worktreeHome, result)) {
    const path = join(config.worktreeHome, name);
    if (trees.some(tree => tree.path === path)) continue;
    offer(config, result, processes, { path, root: config.worktreeHome, idle: AGENT_IDLE, what: 'folder that is not a worktree', why: 'orphaned worktree folder, 3 days old and unused', agent: true, copied: true });
  }
}

/** Whether the checkout a session folder is named after is `folder` or one above it. */
function inCheckout(folder: string, project: string): boolean {
  for (let at = folder; at !== dirname(at); at = dirname(at)) if (encodePath(at) === project) return true;
  return false;
}

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const argument = (flag: string) => new RegExp(`(^|\\0)--${flag}[=\\0]${ID}(\\0|$)`);
const [NEW_ID, RESUMED_ID] = [argument('session-id'), argument('resume')];

/**
 * Whether a Claude command line says which session folder is its own. `--resume` also takes a name,
 * and a fork writes under a new id, not the one it resumed.
 */
const saysItsId = (command: string) => NEW_ID.test(command) || (RESUMED_ID.test(command) && !command.split('\0').includes('--fork-session'));

/**
 * A process naming the session, or a Claude session working in its checkout that does not say which
 * folder is its own, by an id on its command line or a folder it holds open. Any other process in
 * the checkout, such as a service, is no session.
 */
function sessionRunning(processes: Holdings, folder: string, project: string, session: string): string | null {
  const named = processes.processes.find(({ command, environment }) => command.includes(session) || environment.includes(session));
  if (named) return `a running process names its session (pid ${named.pid})`;
  const inside = Buffer.from(folder).toString('latin1');
  const unplaced = processes.processes.find(({ name, held, command }) =>
    name === 'claude' &&
    held.some(([why, open]) => why === 'its working folder is inside' && open !== undefined && inCheckout(open, project)) &&
    !saysItsId(command) &&
    !held.some(([why, open]) => why !== 'its environment names it' && open !== undefined && open !== inside && within(open, inside)));
  return unplaced ? `a Claude session running in its checkout does not say which folder is its (pid ${unplaced.pid})` : null;
}

function listSessions(config: Config, extras: Extras, trees: Worktree[], result: Plan, processes: Holdings) {
  const main = trees[0] && encodePath(trees[0].path);
  // The main checkout by its whole name only: a longer one may be a folder beside it.
  const julia = (name: string) => name === main || (isJuliaSession(name, config.sessionPrefixes) && !/julia-scratch-mon-?\d/i.test(name));
  for (const project of candidates(config, config.sessions, result, julia)) {
    const folder = join(config.sessions, project);
    for (const session of candidates(config, folder, result, name => !name.startsWith(QUARANTINE))) {
      offer(config, result, processes, {
        path: join(folder, session), root: config.sessions, idle: TEMP_IDLE, what: 'session folder', why: 'session scratch, a day old and unused', agent: true,
        refuse: now => session === extras.session ? 'it is the current session' : sessionRunning(now, folder, project, session),
      });
    }
  }
}

/** A test's folder by the name its `mkdtemp` gives it, or by the file naming its run. */
function isTestLeftover(config: Config, path: string, name: string): boolean {
  if (/^(sealed|cs-test)-[A-Za-z0-9]{6}$/.test(name)) return true;
  try {
    return lstat(config, join(path, TEST_OWNER)).isFile();
  } catch {
    // Nothing shows it, so it stays.
    return false;
  }
}

/** Why the run that made the folder keeps it, or null. */
function ownerRunning(path: string): string | null {
  let pid: number;
  try {
    pid = Number(readFileSync(join(path, TEST_OWNER), 'utf8'));
  } catch (error) {
    if (missing(error) || (error as NodeJS.ErrnoException).code === 'EACCES') return null;
    throw error;
  }
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return null;
  }
  return `the test run that made it is running (pid ${pid})`;
}

/** What can be seen without opening anything: the newest change, and whether git is in it. */
function glance(config: Config, path: string) {
  let git = false;
  const shut = <T>(error: unknown, instead: T) => {
    if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
    return instead;
  };
  const walk = (entry: Buffer): number => {
    let info;
    try {
      info = lstat(config, entry);
    } catch (error) {
      return shut(error, 0);
    }
    if (!info.isDirectory()) return info.mtimeMs;
    let children: Buffer[] = [];
    try {
      children = names(entry);
    } catch (error) {
      shut(error, children);
    }
    const has = new Set(children.map(child => child.toString('latin1')));
    if (has.has('.git') || (has.has('HEAD') && has.has('objects') && has.has('refs'))) git = true;
    return children.reduce((newest, child) => Math.max(newest, walk(Buffer.concat([entry, Buffer.from('/'), child]))), info.mtimeMs);
  };
  const newest = walk(Buffer.from(path));
  // A test may date its files back, but not the making of its folder.
  return { git, touched: Math.max(lstat(config, path).birthtimeMs, newest) };
}

/**
 * A folder a test left behind, which may be shut to its owner. Listing changes nothing. Removal opens
 * it, looks through all of it as for any other folder, and shuts it again if anything keeps it.
 */
function offerLeftover(config: Config, result: Plan, processes: Holdings, trees: Worktree[], path: string, root: string) {
  const what = 'test leftover';
  try {
    const info = lstat(config, path);
    const seen = glance(config, path);
    const idle = Date.now() - seen.touched;
    if (idle < LEFTOVER_IDLE) return;
    const kept = (now: Holdings, git: boolean) => wayProblem(config, path, root)
      ?? (info.uid !== process.getuid!() ? 'it belongs to another user' : null)
      ?? (git || trees.some(tree => within(tree.path, path)) ? 'it holds a git checkout or repository' : null)
      ?? ownerRunning(path)
      ?? processUse(config, path, true, now);
    const doubt = kept(processes, seen.git);
    if (doubt) return void result.refused.push(`${path}: kept, ${doubt}`);
    result.targets.push({
      path, bytes: 0, age: age(idle), why: `${what}, an hour old and unused`,
      remove: () => {
        const now = glance(config, path);
        if (Date.now() - now.touched < LEFTOVER_IDLE) return 'it changed since it was listed';
        const why = kept(holdings(config), now.git);
        if (why) return why;
        const opened: Opened[] = [];
        let gone = false;
        try {
          openFolders(path, opened);
          // All of it can be seen now, what was inside a shut folder included.
          const found = survey(config, path, info.dev);
          if (found.reasons.length) return found.reasons.join(', ');
          if (Date.now() - found.newest < LEFTOVER_IDLE) return 'something in a shut folder changed within the hour';
          const refused = removeAside(config, path, `${info.dev}:${info.ino}`);
          gone = !refused;
          return refused;
        } finally {
          if (!gone) shutFolders(opened);
        }
      },
    });
  } catch (error) {
    if (!missing(error)) mention(config, path, `${what}, could not be checked (${message(error)})`, result);
  }
}

function listScratch(config: Config, trees: Worktree[], result: Plan, processes: Holdings) {
  // verify-julia is cleaned by its own rule, emulator-runs is the emulators' own record, and
  // removed-worktree-patches holds the safety copies of work from worktrees that are gone.
  const ownRules = (name: string) => ['verify-julia', 'emulator-runs', '.pnpm-store', 'removed-worktree-patches'].includes(name);
  for (const root of scratchRoots(config)) {
    const standard = config.leftoverRoots?.includes(root) ?? false;
    for (const name of entries(config, root, result).filter(name => !ownRules(name))) {
      const path = join(root, name);
      let info;
      try {
        info = lstat(config, path);
      } catch {
        continue;
      }
      if (standard && info.isDirectory() && isTestLeftover(config, path, name)) {
        offerLeftover(config, result, processes, trees, path, root);
        continue;
      }
      // A worktree has its own rule.
      if (trees.some(tree => tree.path === path)) continue;
      if (standard) offerLeft(config, result, processes, { path, root, idle: SCRATCH_IDLE, what: 'scratch' });
      else if (marked(config, path)) offer(config, result, processes, { path, root, idle: SCRATCH_IDLE, what: 'scratch folder', why: 'scratch, 3 days old and unused', refuse: () => (marked(config, path) ? null : UNMARKED) });
      else mention(config, path, `scratch folder, ${UNMARKED}`, result);
    }
  }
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
    ? pullRefusal(tree, pulls, githubMerged(config))
    : pulls.some(pull => pull.state !== 'OPEN' && !pull.isCrossRepository && pull.headRefOid === tree.head) ? null : 'no merged or closed PR ends at its commit';
  if (finished) return finished;
  if (edited(tree.path)) return 'uncommitted changes';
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
      result.refused.push(`${tree.path}: builds kept, could not be checked (${message(error)})`);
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
        (agentRoot(config, tree.path) ? result.refused : result.needsHuman).push(`${tree.path}: worktree entry with no folder, ${kept}`);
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
      (agentRoot(config, tree.path) ? result.refused : result.needsHuman).push(`${tree.path}: worktree entry with no folder, could not be checked (${message(error)})`);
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
  listTemp(config, extras, trees, result, processes);
  listOrphans(config, trees, result, processes);
  listSessions(config, extras, trees, result, processes);
  listScratch(config, trees, result, processes);
  listLogs(config, extras, trees, result, processes);
  listPrune(config, extras, result);
}
