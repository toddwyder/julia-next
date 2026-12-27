// One backup at a time in a folder: two at once would each compare against the same last backup.
import { mkdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class AlreadyRunning extends Error {}

function running(file: string): boolean {
  const holder = Number(readFileSync(file, 'utf8'));
  // Just created and not yet written, unless it has been empty for a while.
  if (!Number.isInteger(holder) || holder <= 0) return Date.now() - statSync(file).mtimeMs < 60_000;
  try {
    process.kill(holder, 0);
    return true;
  } catch (thrown) {
    return (thrown as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Creates the lock file, only if there is none. */
function take(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 });
    return true;
  } catch (thrown) {
    if ((thrown as NodeJS.ErrnoException).code !== 'EEXIST') throw thrown;
    return false;
  }
}

/**
 * Takes the folder's lock, making the folder if need be, and returns how to let it go. Letting go
 * removes any folder this made and nothing was written into.
 */
export function lock(directory: string): () => void {
  const made = mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, '.backup.lock');
  const busy = new AlreadyRunning(`A backup is already running in ${directory}. If none is, delete ${file}`);
  if (!take(file)) {
    if (running(file)) throw busy;
    // Its owner has ended. Only one run at a time may clear it, or one could delete the other's new lock.
    const clearing = `${file}.clearing`;
    if (!take(clearing)) throw busy;
    try {
      if (running(file)) throw busy;
      rmSync(file, { force: true });
      if (!take(file)) throw busy;
    } finally {
      rmSync(clearing, { force: true });
    }
  }
  return () => {
    rmSync(file, { force: true });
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
