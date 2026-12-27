// The parts of `pnpm clean-server` that decide: what a worktree's facts mean, which paths may be
// deleted at all, which session directory belongs to which folder, and when the disk is too full.
import { isAbsolute, resolve, sep } from 'node:path';

export const HOUR = 3_600_000;
export const IDLE = { worktree: 2 * HOUR, session: 24 * HOUR, temp: 24 * HOUR, verifyRun: 48 * HOUR };
export const DISK_LIMIT = { percent: 80, freeGb: 10 };
const GB = 1024 ** 3;

export const USAGE = 'usage: pnpm clean-server [--apply] | pnpm clean-server --check';
export type Mode = 'dry-run' | 'apply' | 'check';

export function parseArgs(args: string[]): Mode {
  const rest = args.filter(arg => arg !== '--');
  if (!rest.length) return 'dry-run';
  if (rest.length === 1 && rest[0] === '--apply') return 'apply';
  if (rest.length === 1 && rest[0] === '--check') return 'check';
  throw new Error(USAGE);
}

export type Pull = { number: number; headRefName: string; headRefOid: string; state: string; isCrossRepository: boolean };

export type Worktree = { path: string; head: string; branch?: string; locked: boolean; prunable: boolean };

/**
 * Reads `git worktree list --porcelain -z`, where a NUL ends a line and an empty line ends a
 * worktree, so a path may hold anything. The first entry is the main checkout.
 */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain.split('\0\0').filter(Boolean).map(block => {
    const lines = block.split('\0');
    const value = (key: string) => lines.find(line => line.startsWith(`${key} `))?.slice(key.length + 1);
    const has = (key: string) => lines.some(line => line === key || line.startsWith(`${key} `));
    return {
      path: value('worktree')!,
      head: value('HEAD') ?? '',
      branch: value('branch')?.replace('refs/heads/', ''),
      locked: has('locked'),
      prunable: has('prunable'),
    };
  });
}

/** The open pull request a worktree is working on: its branch, or the commit a detached one sits on. */
export function openPull(tree: Worktree, pulls: Pull[]): Pull | undefined {
  return pulls.find(pull => pull.state === 'OPEN'
    && ((!pull.isCrossRepository && pull.headRefName === tree.branch) || pull.headRefOid === tree.head));
}

export type WorktreeFacts = {
  main: boolean;
  locked: boolean;
  name: string;
  branch?: string;
  openPull?: number;
  inUse: boolean;
  idleMs: number;
  /** `git status --porcelain`, untracked files included. */
  changes: number;
  /** Another worktree or git checkout sits somewhere inside it. */
  holdsCheckout: boolean;
  /** Files git is told not to look at (assume-unchanged, skip-worktree). */
  hidden: number;
  /** A merge, rebase, cherry-pick or bisect is half done. */
  midOperation: boolean;
  /** HEAD is on a branch of origin, or is the head of its branch's merged or closed pull request. */
  onGitHub: boolean;
  /** Ignored files that nothing would rebuild. */
  valuables: string[];
};

export type Verdict = { action: 'remove' | 'keep' | 'human'; reason: string };

/** The reasons to leave a worktree alone come first, so a builder at work is never reported. */
export function judgeWorktree(tree: WorktreeFacts): Verdict {
  const keep = (reason: string): Verdict => ({ action: 'keep', reason });
  const human = (reason: string): Verdict => ({ action: 'human', reason });
  if (tree.main) return keep('main checkout');
  if (tree.name === 'temp-live-check' || tree.branch === 'temp-live-check') return keep('temp-live-check');
  if (tree.locked) return keep('locked');
  if (tree.openPull !== undefined) return keep(`PR #${tree.openPull} is open`);
  if (tree.inUse) return keep('a running process is using it');
  if (tree.idleMs < IDLE.worktree) return keep('changed in the last 2 hours');
  if (tree.holdsCheckout) return human('another checkout is inside it');
  if (tree.changes) return human(`${tree.changes} uncommitted change(s)`);
  if (tree.hidden) return human(`${tree.hidden} file(s) marked for git to ignore edits to`);
  if (tree.midOperation) return human('a merge or rebase is half done');
  if (!tree.onGitHub) return human('has commits that are not on GitHub');
  if (tree.valuables.length) return human(`holds ignored files that would be lost: ${tree.valuables.slice(0, 4).join(', ')}${tree.valuables.length > 4 ? ` and ${tree.valuables.length - 4} more` : ''}`);
  return { action: 'remove', reason: 'clean, and every commit is on GitHub' };
}

const inside = (path: string, root: string) => path.startsWith(root + sep);

/**
 * Why `path` may not be deleted, or null if it may. `real` and `realRoot` are the realpaths.
 * Every deletion passes through here.
 */
export function refusal(path: string, real: string, root: string, realRoot: string): string | null {
  if (!path.trim()) return 'empty path';
  if (!isAbsolute(path) || resolve(path) !== path) return 'not a plain absolute path';
  // "/tmp/julia-x" has two segments; anything shorter is a whole top-level directory.
  if (path.split(sep).filter(Boolean).length < 2 || root.split(sep).filter(Boolean).length < 1) return 'path is too short';
  if (!inside(path, root)) return 'outside the folder being cleaned';
  // Neither the folder being cleaned nor anything below it may be reached through a symlink.
  if (realRoot !== root || real !== path) return 'a symlink leads somewhere else';
  return null;
}

/** How Claude Code names a session directory after the folder the session ran in. */
export const encodePath = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-');

/** Names this long are cut off and hashed, so they cannot be traced back. */
const LONGEST_TRACEABLE = 200;

/**
 * Whether the folder a session directory is named after still exists. The name is lossy, so this
 * walks the disk for any folder that would be named that way. `subfolders` returns null for a
 * folder it may not read, which makes the answer unknown.
 */
export function sessionFolder(name: string, subfolders: (path: string) => string[] | null): 'exists' | 'gone' | 'unknown' {
  if (!name.startsWith('-') || name.length >= LONGEST_TRACEABLE) return 'unknown';
  let unreadable = false;
  const search = (folder: string, rest: string): boolean => {
    const children = subfolders(folder);
    if (!children) {
      unreadable = true;
      return false;
    }
    return children.some(child => {
      const encoded = encodePath(child);
      if (rest === encoded) return true;
      return rest.startsWith(`${encoded}-`) && search(`${folder === '/' ? '' : folder}/${child}`, rest.slice(encoded.length + 1));
    });
  };
  if (search('/', name.slice(1))) return 'exists';
  return unreadable ? 'unknown' : 'gone';
}

export const gb = (bytes: number) => `${(bytes / GB).toFixed(2)} GB`;

export type Disk = { used: number; free: number };

/** Percent full the way `df` counts it: of the space an ordinary user can have. */
export function disk({ used, free }: Disk): { summary: string; warning?: string } {
  const percent = Math.ceil((used / (used + free)) * 100);
  const summary = `Disk: ${percent}% full, ${(free / GB).toFixed(1)} GB free`;
  if (percent <= DISK_LIMIT.percent && free >= DISK_LIMIT.freeGb * GB) return { summary };
  return { summary, warning: `WARNING: the server disk is ${percent}% full with ${(free / GB).toFixed(1)} GB free (limit: over ${DISK_LIMIT.percent}% full or under ${DISK_LIMIT.freeGb} GB free).` };
}

/** Folders whose contents a build or a test run makes again. */
const REBUILDABLE = new Set(['node_modules', '.next', '.turbo', 'dist', 'build', 'coverage', '.e2e', 'test-results', 'playwright-report']);

/** Files a build or an emulator run makes again, by exact name and only at the worktree root. */
const GENERATED = /^(next-env\.d\.ts|tsconfig\.tsbuildinfo|(firebase|firestore|ui)-debug\.log|\.emulators-[^/]+\.json)$/;

/** `entry` is a line of `git ls-files --directory`: a folder ends in a slash. */
export const rebuildable = (entry: string) => GENERATED.test(entry) || entry.split('/').slice(0, -1).some(folder => REBUILDABLE.has(folder));

/** The names session folders of Julia's own worktrees start with. */
export const sessionPrefixes = (home: string, scratch: string) =>
  [`${home}/.t3/worktrees/julia-next`, scratch].map(folder => `${encodePath(folder)}-`);

/** Julia's scratch folder also holds work for other projects, which is theirs. */
export const isJuliaSession = (name: string, prefixes: string[]) =>
  prefixes.some(prefix => name.startsWith(prefix)) && !/moneypenny/i.test(name);

const REPOSITORY = 'toddwyder/julia-next';
const PULL_LIMIT = 10_000;

/** The repository is named, so that neither the folder nor the environment can pick another. */
export function ghCommand(environment: Record<string, string | undefined>): { args: string[]; env: Record<string, string | undefined> } {
  const { GH_REPO: _repo, GH_HOST: _host, ...env } = environment;
  return { args: ['pr', 'list', '--repo', REPOSITORY, '--state', 'all', '--limit', String(PULL_LIMIT), '--json', 'number,headRefName,headRefOid,state,isCrossRepository'], env };
}

/** A list cut off at the limit could be missing the open pull request that protects a worktree. */
export function parsePulls(json: string): Pull[] {
  const pulls: unknown = JSON.parse(json);
  if (!Array.isArray(pulls) || pulls.length >= PULL_LIMIT) throw new Error('the pull request list is not complete');
  return pulls as Pull[];
}
