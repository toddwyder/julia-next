// A folder for one test, in the scratch folder, gone when the test ends even if the case shut it.
// A shut folder that stays cannot be listed or removed, and the server's cleaner had to be taught to.
// `sealed-folders.test.ts` fails when a test leaves one.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { markDisposable } from './julia-tmp.ts';
import { openFolders } from './open-folders.ts';
import { scratchDir } from './scratch-dir.mjs';

const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export function testFolder(t: { after: (done: () => void) => void }, prefix: string): string {
  mkdirSync(scratchDir, { recursive: true });
  const top = mkdtempSync(join(scratchDir, prefix));
  markDisposable(top);
  // The test gets a folder inside, so that the marker is not among its files.
  const made = join(top, 'case');
  mkdirSync(made, { mode: 0o700 });
  const open = () => openFolders(top);
  // A test run that is stopped runs no cleanup of its own.
  const stopped = (signal: NodeJS.Signals) => { open(); process.kill(process.pid, signal); };
  for (const signal of STOPS) process.once(signal, stopped);
  t.after(() => {
    for (const signal of STOPS) process.removeListener(signal, stopped);
    open();
    rmSync(top, { recursive: true, force: true });
  });
  return made;
}
