// A name does not show that Julia made a temp folder, or that it may be thrown away: a backup can be
// saved to one with any name. So the server's cleaner removes only a `julia-` folder holding the
// marker written here. Browsers and tools name their own folders the same for every project; a run
// that calls `useJuliaTmp` puts them inside a marked one.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const PREFIX = 'julia-run-';

/** A file of this name in a temp folder says Julia made the folder to be thrown away. */
export const DISPOSABLE = '.julia-disposable';

/** A file of this name in a test's folder holds the pid of the test run that made it. */
export const TEST_OWNER = '.julia-test-owner';

export const markDisposable = (folder: string) => writeFileSync(join(folder, DISPOSABLE), '');

/** Points TMPDIR, for this process and those it starts, at a folder of Julia's. Once per run. */
export function useJuliaTmp(environment: Record<string, string | undefined> = process.env): string {
  const current = environment.TMPDIR;
  if (current && basename(current).startsWith(PREFIX)) return current;
  environment.TMPDIR = mkdtempSync(join(current || tmpdir(), PREFIX));
  markDisposable(environment.TMPDIR);
  return environment.TMPDIR;
}
