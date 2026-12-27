// One backup at a time in a folder: two at once would each compare against the same last backup.
//
// A lock is a small record that says it is one. Only such a record is ever deleted here, so no
// other file can be lost to the lock, and whatever a crashed run leaves clears itself.
import { randomBytes } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** No backup may have a name that starts like this. */
export const LOCK_NAME = '.julia-backup.lock';
const MARKER = 'backup-lock';
const MINUTE = 60_000;
/** A backup takes seconds, so a lock this old was left behind, whatever now has its process number. */
const LOCK_LIFE = 60 * MINUTE;
const CLEARING_LIFE = 10 * MINUTE;

export class AlreadyRunning extends Error {}

/** The process that wrote a lock record and how long ago, or nothing for any other file. */
function record(file: string): { pid: number; age: number } | undefined {
  try {
    const there = lstatSync(file);
    if (!there.isFile() || there.size > 200) return undefined;
    const { julia, pid } = JSON.parse(readFileSync(file, 'utf8'));
    return julia === MARKER && Number.isInteger(pid) && pid > 0 ? { pid, age: Date.now() - there.mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (thrown) {
    return (thrown as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function leftBehind(file: string, life: number): boolean {
  const found = record(file);
  return found !== undefined && (!alive(found.pid) || found.age > life);
}

/** Creates the record with its contents already in it, only if there is no file of that name. */
function take(file: string): boolean {
  const draft = `${file}.${randomBytes(4).toString('hex')}`;
  writeFileSync(draft, JSON.stringify({ julia: MARKER, pid: process.pid }), { flag: 'wx', mode: 0o600 });
  try {
    linkSync(draft, file);
    return true;
  } catch (thrown) {
    if ((thrown as NodeJS.ErrnoException).code !== 'EEXIST') throw thrown;
    return false;
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Takes a name whose record was left behind. */
function takeOver(file: string, life: number): boolean {
  if (take(file)) return true;
  if (!leftBehind(file, life)) return false;
  rmSync(file, { force: true });
  return take(file);
}

/**
 * Takes the folder's lock, making the folder if need be, and returns how to let it go. Letting go
 * removes any folder this made and nothing was written into.
 */
export function lock(directory: string): () => void {
  const made = mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, LOCK_NAME);
  const busy = new AlreadyRunning(`A backup is already running in ${directory}. If none is, move ${file} away`);
  if (!take(file)) {
    if (!leftBehind(file, LOCK_LIFE)) throw busy;
    // Only one run at a time may clear it, or one could delete the other's new lock.
    const clearing = `${file}.clearing`;
    if (!takeOver(clearing, CLEARING_LIFE)) throw busy;
    try {
      if (!takeOver(file, LOCK_LIFE)) throw busy;
    } finally {
      rmSync(clearing, { force: true });
    }
  }
  return () => {
    if (record(file)?.pid === process.pid) rmSync(file, { force: true });
    if (!made) return;
    for (let at = directory; ; at = dirname(at)) {
      try {
        rmdirSync(at);
      } catch {
        return;
      }
      if (at === made) return;
    }
  };
}
