// A folder for one test, in the scratch folder, gone when the test ends even if the case shut it.
// A shut folder that stays cannot be listed or removed, and the server's cleaner had to be taught to.
// `sealed-folders.test.ts` fails when a test leaves one.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { scratchDir } from './scratch-dir.mjs';

const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export function testFolder(t: { after: (done: () => void) => void }, prefix: string): string {
  mkdirSync(scratchDir, { recursive: true });
  const made = mkdtempSync(join(scratchDir, prefix));
  const open = () => { if (existsSync(made)) chmodSync(made, 0o700); };
  // A test run that is stopped runs no cleanup of its own.
  const stopped = (signal: NodeJS.Signals) => { open(); process.kill(process.pid, signal); };
  for (const signal of STOPS) process.once(signal, stopped);
  t.after(() => {
    for (const signal of STOPS) process.removeListener(signal, stopped);
    open();
    rmSync(made, { recursive: true, force: true });
  });
  return made;
}
