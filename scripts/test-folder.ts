// A folder for one test, in the scratch folder. It is gone when the test ends, fails or times out,
// or its run is stopped, even if the case took its permissions away. What a killed run leaves,
// `pnpm clean-server` removes.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { openFolders } from './open-folders.ts';
import { scratchDir } from './scratch-dir.mjs';

const left = new Set<string>();

function remove(folder: string) {
  openFolders(folder);
  rmSync(folder, { recursive: true, force: true });
  left.delete(folder);
}

const removeLeft = () => left.forEach(remove);

// A run that is stopped runs no cleanup of its own.
process.once('exit', removeLeft);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    removeLeft();
    process.kill(process.pid, signal);
  });
}

export function testFolder(t: { after: (done: () => void) => void }, prefix: string, parent: string = scratchDir): string {
  mkdirSync(parent, { recursive: true });
  const made = mkdtempSync(join(parent, prefix));
  left.add(made);
  t.after(() => remove(made));
  return made;
}
