// The parts of `pnpm clean-server` that decide: what a worktree's facts mean, which paths may be
// deleted at all, which session directory belongs to which folder, and when the disk is too full.
import { isAbsolute, resolve, sep } from 'node:path';

export const HOUR = 3_600_000;
export const IDLE = { worktree: 2 * HOUR, session: 24 * HOUR, temp: 24 * HOUR, verifyRun: 48 * HOUR, log: 14 * 24 * HOUR };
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

/** Reads `git worktree list --porcelain`. The first entry is the main checkout. */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain.split('\n\n').filter(Boolean).map(block => {
    const lines = block.split('\n');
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
  /** A merge, rebase, cherry-pick or bisect is half done. */
  midOperation: boolean;
  /** HEAD is on a branch of origin, or inside a merged or closed pull request. */
  onGitHub: boolean;
  /** Ignored credential files that the main checkout does not hold an identical copy of. */
  secrets: string[];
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
  if (tree.changes) return human(`${tree.changes} uncommitted change(s)`);
  if (tree.midOperation) return human('a merge or rebase is half done');
  if (!tree.onGitHub) return human('has commits that are not on GitHub');
  if (tree.secrets.length) return human(`holds its own ${tree.secrets.join(', ')}`);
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
  // The root may itself sit behind a symlink; below it, nothing may.
  if (real !== realRoot + path.slice(root.length)) return 'a symlink leads somewhere else';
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

/** T3 writes `x.log`, `x.ndjson` and rotated `x.log.1`. Anything else in its log folder is left. */
export const isLogFile = (name: string) => /\.(log|ndjson)(\.\d+)?$/.test(name);

export const gb = (bytes: number) => `${(bytes / GB).toFixed(2)} GB`;

export type Disk = { used: number; free: number };

/** Percent full the way `df` counts it: of the space an ordinary user can have. */
export function disk({ used, free }: Disk): { summary: string; warning?: string } {
  const percent = Math.ceil((used / (used + free)) * 100);
  const summary = `Disk: ${percent}% full, ${(free / GB).toFixed(1)} GB free`;
  if (percent <= DISK_LIMIT.percent && free >= DISK_LIMIT.freeGb * GB) return { summary };
  return { summary, warning: `WARNING: the server disk is ${percent}% full with ${(free / GB).toFixed(1)} GB free (limit: over ${DISK_LIMIT.percent}% full or under ${DISK_LIMIT.freeGb} GB free).` };
}
