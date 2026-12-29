// The parts of `pnpm clean-server` that decide by name and number alone.
import { sep } from 'node:path';

const HOUR = 3_600_000;
export const IDLE_BEFORE_REMOVAL = 48 * HOUR;
/** How long what an agent left, with no marker on it, rests before it goes. */
export const AGENT_IDLE = 72 * HOUR;
/** What agents call their folders and files in a temp folder. */
export const isAgentTempName = (name: string) => /^(julia-|jul\d+-review\.)/.test(name);
/** How a worktree an agent makes in the home folder is named. */
export const isAgentWorktreeName = (name: string) => name.startsWith('julia-wt-');
/** A "Needs a human" line younger than this does not make `--check` fail. */
export const OVERDUE_AFTER = 72 * HOUR;
export const DISK_LIMIT = { percent: 85, freeGb: 10 };
const GB = 1024 ** 3;

export const USAGE = 'usage: pnpm clean-server [--apply [--after-merge]] | pnpm clean-server --check';
export type Mode = 'dry-run' | 'apply' | 'after-merge' | 'check';

export function parseArgs(args: string[]): Mode {
  const rest = args.filter(arg => arg !== '--');
  if (!rest.length) return 'dry-run';
  if (rest.length === 1 && rest[0] === '--apply') return 'apply';
  if (rest.length === 2 && rest.includes('--apply') && rest.includes('--after-merge')) return 'after-merge';
  if (rest.length === 1 && rest[0] === '--check') return 'check';
  throw new Error(USAGE);
}

/** After a merge, what waits for a person is not a failure of the merge; a clean that failed is. */
export const exitFor = (mode: Mode, exit: number) => (mode === 'after-merge' && exit === 1 ? 0 : exit);

/** verify-julia names a checkout's folder by a hash, and each run in it by its time and a suffix. */
export const isCheckoutName = (name: string) => /^[0-9a-f]{16}$/.test(name);
export const isRunName = (name: string) => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]{6}$/.test(name);

/** How Claude Code names a session directory after the folder the session ran in. */
export const encodePath = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-');

/** The names session folders of Julia's own worktrees and scratch start with. */
export const sessionPrefixes = (home: string, scratch: string) =>
  [`${home}/.t3/worktrees/julia-next`, scratch].map(folder => `${encodePath(folder)}-`);

/** Julia's scratch folder also holds work for other projects, which is theirs. */
export const isJuliaSession = (name: string, prefixes: string[]) =>
  prefixes.some(prefix => name.startsWith(prefix)) && !/moneypenny/i.test(name);

/** `prunable` is that git no longer finds its folder. */
export type Worktree = { path: string; head: string; branch?: string; locked: boolean; prunable?: boolean };
export type Pull = { number: number; headRefName: string; headRefOid: string; state: string; isCrossRepository: boolean };

/**
 * Why the pull requests do not let this worktree go, or null. Only a merged or closed one of this
 * repository, on the same branch and ending at the very commit checked out, does.
 */
export function pullRefusal(tree: Worktree, pulls: Pull[]): string | null {
  if (!tree.branch) return 'detached HEAD';
  const open = pulls.find(pull => pull.state === 'OPEN' && (pull.headRefName === tree.branch || pull.headRefOid === tree.head));
  if (open) return `PR #${open.number} is open`;
  const finished = pulls.filter(pull => (pull.state === 'MERGED' || pull.state === 'CLOSED') && !pull.isCrossRepository && pull.headRefName === tree.branch);
  if (!finished.length) return 'its branch has no merged or closed PR';
  return finished.some(pull => pull.headRefOid === tree.head) ? null : "its HEAD is not the PR's head commit";
}

/** Where the browser tests write their reports. */
const BROWSER_TEST_OUTPUT = '.agents/skills/verify-julia/.e2e/';

/**
 * Ignored entries (`git ls-files --directory`) that may be lost with a worktree: exact paths from
 * its root. A folder's entry ends in a slash; a file's or a symlink's does not. Whatever is inside
 * one of the listed folders is rebuildable by definition, hand-written files included.
 */
export const isRebuildable = (entry: string) => entry === BROWSER_TEST_OUTPUT ||
  /^(node_modules\/|\.next\/|next-env\.d\.ts|tsconfig\.tsbuildinfo|(firebase|firestore|ui)-debug\.log|\.emulators-[^/]+\.json)$/.test(entry);

export const REPOSITORY = 'toddwyder/julia-next';
const PULL_LIMIT = 10_000;

/** `gh` without the variables that could point it at another repository. */
export function ghEnvironment(environment: Record<string, string | undefined>): Record<string, string | undefined> {
  const { GH_REPO: _repo, GH_HOST: _host, ...env } = environment;
  return env;
}

/** The repository is named, so that neither the folder nor the environment can pick another. */
export function ghCommand(environment: Record<string, string | undefined>): { args: string[]; env: Record<string, string | undefined> } {
  return { args: ['pr', 'list', '--repo', REPOSITORY, '--state', 'all', '--limit', String(PULL_LIMIT), '--json', 'number,headRefName,headRefOid,state,isCrossRepository'], env: ghEnvironment(environment) };
}

/** A list cut off at the limit could be missing the open pull request that protects a worktree. */
export function parsePulls(json: string): Pull[] {
  const pulls: unknown = JSON.parse(json);
  if (!Array.isArray(pulls) || pulls.length >= PULL_LIMIT) throw new Error('the pull request list is not complete');
  return pulls as Pull[];
}

/** Reads `git worktree list --porcelain -z`. The main checkout is first. */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain.split('\0\0').filter(Boolean).map(block => {
    const lines = block.split('\0');
    const value = (key: string) => lines.find(line => line.startsWith(`${key} `))?.slice(key.length + 1);
    const locked = lines.some(line => line === 'locked' || line.startsWith('locked '));
    const prunable = lines.some(line => line === 'prunable' || line.startsWith('prunable '));
    return { path: value('worktree')!, head: value('HEAD') ?? '', branch: value('branch')?.replace('refs/heads/', ''), locked, ...(prunable && { prunable }) };
  });
}

/** The mount points of `/proc/self/mountinfo`, which writes a space and the like as `\040`. */
export const parseMounts = (mountinfo: string) => mountinfo.split('\n').filter(Boolean)
  .map(line => decodeOctal(line.split(' ')[4]));

/** Whether `path` is `folder` or sits under it. */
export const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

/** Where systemd keeps a user's own manager and key agent, which no user process may look into. */
const USER_SERVICES: [unit: string, names: string[]][] = [
  ['init.scope', ['systemd', '(sd-pam)']],
  ['app.slice/gpg-agent.service', ['gpg-agent']],
];

/** Whether a process is one of those: neither its name nor its unit alone is enough. */
export const isUserService = (name: string, cgroup: string, uid: number) =>
  USER_SERVICES.some(([unit, names]) =>
    names.includes(name) && cgroup === `0::/user.slice/user-${uid}.slice/user@${uid}.service/${unit}`);

export const isUtf8 = (name: Buffer) => Buffer.from(name.toString('utf8'), 'utf8').equals(name);

export const size = (bytes: number) => bytes >= GB / 10 ? `${(bytes / GB).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

export function age(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / HOUR));
  return hours < 48 ? `${hours}h old` : `${Math.floor(hours / 24)}d old`;
}

/** Percent full the way `df` counts it: of the space an ordinary user can have. */
export function disk({ used, free }: { used: number; free: number }): { summary: string; warning?: string } {
  const percent = Math.ceil((used / (used + free)) * 100);
  const summary = `Disk: ${percent}% full, ${(free / GB).toFixed(1)} GB free`;
  if (percent <= DISK_LIMIT.percent && free >= DISK_LIMIT.freeGb * GB) return { summary };
  return { summary, warning: `WARNING: the server disk is ${percent}% full with ${(free / GB).toFixed(1)} GB free (limit: over ${DISK_LIMIT.percent}% full or under ${DISK_LIMIT.freeGb} GB free).` };
}

/** `/proc/<pid>/maps` writes a newline and the like in a path as `\012`. */
export const decodeOctal = (text: string) => text.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));
