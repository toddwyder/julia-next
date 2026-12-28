// Where Julia puts scratch: the server's second disk where it is writable, so that runs and test
// folders do not fill `/`, and the home folder everywhere else (CI, a laptop).
//
// JavaScript because the owner's decision test `backup.test.ts` imports it by this name.
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The shared server's second disk. */
export const SHARED_DISK = '/srv/agent';

export const homeScratchDir = join(homedir(), '.local', 'state', 'julia-scratch');

/** `work` if this user may make things in it. */
export function scratchIn(work) {
  try {
    accessSync(work, constants.W_OK | constants.X_OK);
    return join(work, 'julia-scratch');
  } catch {
    return homeScratchDir;
  }
}

export const scratchDir = scratchIn(join(SHARED_DISK, 'work'));
