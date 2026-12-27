// The parts of `pnpm clean-server` that decide by name and number alone.
import { sep } from 'node:path';

const HOUR = 3_600_000;
export const IDLE_BEFORE_REMOVAL = 48 * HOUR;
/** A "Needs a human" line younger than this does not make `--check` fail. */
export const OVERDUE_AFTER = 72 * HOUR;
export const DISK_LIMIT = { percent: 85, freeGb: 10 };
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

/**
 * The only folders that may be removed from /tmp: the prefixes Julia's tests and scripts give
 * `mkdtemp`, and the two Playwright gives its own. Each is followed by exactly six characters.
 */
export const TEMP_PREFIXES = [
  'agent-brief-', 'agent-links-', 'doc-models-clean-', 'doc-models-evidence-', 'doc-models-plant-',
  'emulator-ports-', 'firebase-session-', 'font-hosts-', 'font-sources-', 'julia-triage-',
  'lockfiles-clean-', 'lockfiles-installed-', 'lockfiles-npm-', 'lockfiles-unlocked-', 'lockfiles-yarn-',
  'new-files-typescript-', 'no-adr-clean-', 'no-adr-plant-', 'no-fakes-', 'node-gyp-headers-',
  'personal-paths-fixture-', 'personal-paths-nested-', 'skill-names-', 'test-owners-', 'vendor-fonts-',
  'playwright-artifacts-', 'playwright_chromiumdev_profile-',
];

export const isTempName = (name: string) =>
  TEMP_PREFIXES.some(prefix => name.startsWith(prefix) && /^[A-Za-z0-9]{6}$/.test(name.slice(prefix.length)));

/** verify-julia names a checkout's folder by a hash, and each run in it by its time and a suffix. */
export const isCheckoutName = (name: string) => /^[0-9a-f]{16}$/.test(name);
export const isRunName = (name: string) => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]{6}$/.test(name);

/** How Claude Code names a session directory after the folder the session ran in. */
export const encodePath = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-');

/** The names session folders of Julia's own worktrees start with. */
export const sessionPrefixes = (home: string, scratch: string) =>
  [`${home}/.t3/worktrees/julia-next`, scratch].map(folder => `${encodePath(folder)}-`);

/** Julia's scratch folder also holds work for other projects, which is theirs. */
export const isJuliaSession = (name: string, prefixes: string[]) =>
  prefixes.some(prefix => name.startsWith(prefix)) && !/moneypenny/i.test(name);

export type Worktree = { path: string; head: string; branch?: string; locked: boolean };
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
 * its root. A folder's entry ends in a slash; a file's or a symlink's does not.
 */
export const isRebuildable = (entry: string) => entry === BROWSER_TEST_OUTPUT ||
  /^(node_modules\/|\.next\/|next-env\.d\.ts|tsconfig\.tsbuildinfo|(firebase|firestore|ui)-debug\.log|\.emulators-[^/]+\.json)$/.test(entry);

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

/** Reads `git worktree list --porcelain -z`. The main checkout is first. */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain.split('\0\0').filter(Boolean).map(block => {
    const lines = block.split('\0');
    const value = (key: string) => lines.find(line => line.startsWith(`${key} `))?.slice(key.length + 1);
    const locked = lines.some(line => line === 'locked' || line.startsWith('locked '));
    return { path: value('worktree')!, head: value('HEAD') ?? '', branch: value('branch')?.replace('refs/heads/', ''), locked };
  });
}

/** The mount points of `/proc/self/mountinfo`, which writes a space and the like as `\040`. */
export const parseMounts = (mountinfo: string) => mountinfo.split('\n').filter(Boolean)
  .map(line => line.split(' ')[4].replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))));

/** Whether `path` is `folder` or sits under it. */
export const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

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
