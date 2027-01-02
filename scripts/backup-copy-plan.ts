// What `pnpm -s backup-copy` decides, with no network and no disk: whether the repository is private,
// whether its branch was changed by hand, which files the next commit keeps, which backup on this
// server is sent, and what a run is reported as.
import { checkDocuments, expired, parseBackup, recipeCount, type Backup } from './backup-format.ts';
import { HOUSEHOLD_PROJECT } from './backup-firestore.ts';

export const REPOSITORY = 'toddwyder-machine/julia-backups';
export const BRANCH = 'main';
/** The daily backups kept, beside the four weekly ones: what `pnpm -s backup --keep 7` keeps. */
const KEPT_DAYS = 7;
/** The backup's own file names: the day, then the run of that day from the second on. */
export const DAILY = /^julia-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.json$/;
/** A copy's name on GitHub: the backup's own with `.gz`, or without it for one made before copies were packed. */
const COPY = /^julia-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.json(?:\.gz)?$/;
/** The name of the file a copy holds. */
const unpackedName = (name: string) => name.replace(/\.gz$/, '');
/** A day and two hours: a daily run that starts late, or the 25-hour day in autumn, is not a missed one. */
export const STALE_AFTER = 26 * 3_600_000;

export type Place = { repository: string; branch: string };
export type Entry = { path: string; mode: string; type: string; sha: string };
export type Commit = { message: string; tree: { sha: string }; parents: unknown[] };
export type Held = { commit: string; files: Entry[]; newest: string | undefined; byHand: boolean };
export type Result = { outcome: 'ok' | 'stale' | 'refused' | 'failed'; message: string; file?: string; bytes?: number; capturedAt?: string };

/**
 * The repository's id, only if the answer about it says it is private and is the one named. A
 * missing or unclear answer is no.
 */
export function privateId(answer: unknown, repository: string): string | undefined {
  const { full_name, private: hidden, visibility, node_id } = (answer ?? {}) as Record<string, unknown>;
  const sure = hidden === true && visibility === 'private' && String(full_name).toLowerCase() === repository.toLowerCase();
  return sure && typeof node_id === 'string' ? node_id : undefined;
}

/** Whether a listing names every file the branch holds: not cut short, and no folder in it. */
export const listedWhole = ({ truncated, tree }: { truncated?: unknown; tree: Entry[] }) => truncated === false && tree.every(entry => entry.type === 'blob');

/** What a commit and the files it lists say the branch holds. */
export function heldBy(sha: string, commit: Commit, files: Entry[]): Held {
  // A new repository has one commit of its own and no copy in it.
  const unused = commit.parents.length === 0 && !files.some(entry => COPY.test(entry.path));
  const ours = commit.parents.length === 0 && commit.message.split('\n').includes(`tree=${commit.tree.sha}`);
  return { commit: sha, files, newest: /^newest=(\S+)$/m.exec(commit.message)?.[1], byHand: !ours && !unused };
}

/** The message of the commit that lists `tree`. */
export function commitMessage(held: Pick<Held, 'newest'>, capturedAt: string, tree: string): string {
  const newest = held.newest && held.newest > capturedAt ? held.newest : capturedAt;
  return `Julia's recipe backups\n\nnewest=${newest}\ntree=${tree}`;
}

/**
 * What the copy of `name` is held as. A copy already there, plain or packed, keeps its name and its
 * sha, so that no send writes over it, one that takes over a branch changed by hand included. A new
 * one is packed, under its own name or the day's next free one if another file has it. `sha` is what
 * the packed and the plain file would be held as.
 */
export function nameFor(files: Entry[], name: string, sha: { packed: string; plain: string }): { path: string; sha: string; there: boolean } {
  const day = DAILY.exec(name)![1];
  for (let run = 1, candidate = name; ; run += 1, candidate = `julia-${day}-${run}.json`) {
    const packed = `${candidate}.gz`;
    const taken = files.filter(entry => unpackedName(entry.path) === candidate);
    const same = taken.find(entry => entry.sha === (entry.path === packed ? sha.packed : sha.plain));
    if (same) return { path: same.path, sha: same.sha, there: true };
    if (!taken.length) return { path: packed, sha: sha.packed, there: false };
  }
}

/** The files of the next commit: what is held and the new copy, less what 7 daily and 4 weekly drops. */
export function nextFiles(held: Entry[], name: string, sha: string): Entry[] {
  const all = [...held.filter(entry => entry.path !== name), { path: name, mode: '100644', type: 'blob', sha }];
  const dropped = new Set(expired(all.map(entry => unpackedName(entry.path)), KEPT_DAYS));
  return all.filter(entry => !dropped.has(unpackedName(entry.path))).map(({ path, mode, type, sha }) => ({ path, mode, type, sha }));
}

/** A file name's place in order: its day, then the run of that day. */
const rank = (name: string) => name.replace(COPY, (_, day, run = 1) => `${day} ${String(run).padStart(4, '0')}`);

/** The copy's name that is latest. */
export const latestName = (names: string[]) => names.filter(name => COPY.test(name)).toSorted((a, b) => (rank(a) < rank(b) ? -1 : 1)).at(-1);

/** `passedOver` says what is wrong with a household file newer than this one. */
export type Chosen = { name: string; content: Buffer; backup: Pick<Backup, 'project' | 'capturedAt'>; passedOver?: string };

/** What `pnpm -s backup` refuses to write, or a restore to take, throws. */
function checkWhole({ project, documents }: Backup): void {
  if (!recipeCount(documents)) throw new Error('It holds no recipes');
  if (!documents.some(document => document.path === 'household/members')) throw new Error('household/members is not in it');
  checkDocuments(documents, project);
}

/** A file's backup, if it passes every check. */
export function wholeBackup(name: string, content: Buffer): Chosen {
  const backup = parseBackup(content.toString('utf8'));
  checkWhole(backup);
  return { name, content, backup };
}

/**
 * The household backup made last, by the time written in it, among those that pass their checks.
 * One that fails them and is newer is named in `passedOver`, or thrown when none passes. A file
 * too damaged to say when it was made is placed by its name. A file that could not be read comes
 * as the error. The files are taken one at a time and only the newest is held on to, so a folder of
 * large backups need not fit in memory.
 */
export function pickBackup(files: Iterable<{ name: string; content: Buffer | Error }>): Chosen | undefined {
  let newest: Chosen | undefined;
  const failed: { name: string; why: string; capturedAt?: string }[] = [];
  for (const { name, content } of files) {
    let backup: Backup | undefined;
    try {
      if (content instanceof Error) throw content;
      backup = parseBackup(content.toString('utf8'));
      if (backup.project !== HOUSEHOLD_PROJECT) continue;
      checkWhole(backup);
      if (!newest || backup.capturedAt > newest.backup.capturedAt) newest = { name, content, backup: { project: backup.project, capturedAt: backup.capturedAt } };
    } catch (thrown) {
      failed.push({ name, why: (thrown as Error).message, capturedAt: backup?.capturedAt });
    }
  }
  const later = failed.filter(bad => !newest || (bad.capturedAt ? bad.capturedAt > newest.backup.capturedAt : rank(bad.name) > rank(newest.name)));
  const passedOver = later.map(bad => `${bad.name} failed its checks (${bad.why})`).join('; ');
  if (!passedOver) return newest;
  if (!newest) throw new Error(passedOver);
  return { ...newest, passedOver };
}

/** Whether a backup of `project` may go to `place`: where the household's copies are, only its own. */
export const mayGo = (place: Place, project: string) => project === HOUSEHOLD_PROJECT || place.repository !== REPOSITORY || place.branch !== BRANCH;

/** How a run that got `chosen` onto the branch, as `file`, went. */
export function arrived({ content, backup, passedOver }: Chosen, file: string, now: number): Result {
  const sent = { file, bytes: content.length, capturedAt: backup.capturedAt };
  if (passedOver) return { outcome: 'failed', message: `${passedOver}. The older ${file} is on GitHub`, ...sent };
  if (now - Date.parse(backup.capturedAt) > STALE_AFTER) return { outcome: 'stale', message: `${file} is on GitHub, but it was backed up over ${STALE_AFTER / 3_600_000} hours ago`, ...sent };
  return { outcome: 'ok', message: `${file} is on GitHub`, ...sent };
}

/** What is reported for an outcome. */
export const reportOf = (outcome: Result['outcome']) => ({
  name: 'julia-next.backup-copy',
  fields: { action: 'copy', outcome },
});

/** What `pnpm observe` says about the newest copy. It reads GitHub, so a send that never ran shows. */
export function describeCopy(held: Pick<Held, 'newest' | 'byHand'>, now = Date.now()): string {
  const head = `Backup copy on GitHub (${REPOSITORY}):`;
  if (held.byHand) return `${head} CHANGED BY HAND, so no copy is being sent (scripts/backup-copy.ts)`;
  if (!held.newest) return `${head} STALE, there is none`;
  const hours = Math.floor((now - Date.parse(held.newest)) / 3_600_000);
  const stale = !(now - Date.parse(held.newest) <= STALE_AFTER);
  return `${head} ${stale ? 'STALE, ' : ''}the newest was backed up ${held.newest}, ${hours} hours ago${stale ? '. Run pnpm -s backup, then pnpm -s backup-copy' : ''}`;
}
