// One backup at a time in a folder: two at once would each compare against the same last backup.
//
// The lock is a name in Linux's abstract socket namespace. The kernel gives it to one process at a
// time and takes it back when that process ends, however it ends, so no lock file is left behind
// and there is nothing stale to take over. It works on one machine, which is where the daily run is.
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname } from 'node:path';

export class AlreadyRunning extends Error {}

/**
 * Takes the folder's lock, making the folder if need be, and returns how to let it go. Letting go
 * removes any folder this made and nothing was written into.
 */
export async function lock(directory: string): Promise<() => void> {
  if (process.platform !== 'linux') throw new Error('The backup lock needs Linux');
  const made = mkdirSync(directory, { recursive: true, mode: 0o700 });
  const name = `\0julia-backup-${createHash('sha256').update(realpathSync(directory)).digest('hex').slice(0, 32)}`;
  const held = createServer(caller => caller.destroy());
  try {
    await new Promise<void>((taken, refused) => held.once('error', refused).listen(name, taken));
  } catch (thrown) {
    if ((thrown as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw thrown;
    throw new AlreadyRunning(`A backup is already running in ${directory}`);
  }
  held.unref();
  return () => {
    held.close();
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
