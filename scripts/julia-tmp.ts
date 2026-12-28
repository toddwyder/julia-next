// Browsers and tools name their temp folders the same for every project, so the server's cleaner
// cannot tell Julia's apart. A run that calls this puts them inside a `julia-` folder, which it can.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const PREFIX = 'julia-run-';

/** Points TMPDIR, for this process and those it starts, at a folder of Julia's. Once per run. */
export function useJuliaTmp(environment: Record<string, string | undefined> = process.env): string {
  const current = environment.TMPDIR;
  if (current && basename(current).startsWith(PREFIX)) return current;
  environment.TMPDIR = mkdtempSync(join(current || tmpdir(), PREFIX));
  return environment.TMPDIR;
}
