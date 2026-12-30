// The Google master token the sync signs in with: a private file on this server, and nowhere else.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type Account = { email: string; token: string };

export const accountFile = () => join(homedir(), '.local/state/julia-keep/master-token');

/** The signed-in account, or nothing when nobody has signed in yet. */
export function readAccount(file = accountFile()): Account | undefined {
  let held: string;
  try {
    held = readFileSync(file, 'utf8');
  } catch (thrown) {
    if ((thrown as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw thrown;
  }
  return JSON.parse(held) as Account;
}

/** How often a new sign-in is looked for while one is wanted. Each look is a Firestore read. */
export const lookEvery = (held: Account | undefined) => held ? 5_000 : 60_000;

/** Only this user can read it, from its first moment. */
export function writeAccount(account: Account, file = accountFile()) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  chmodSync(dirname(file), 0o700);
  writeFileSync(`${file}.new`, JSON.stringify(account), { mode: 0o600 });
  chmodSync(`${file}.new`, 0o600);
  renameSync(`${file}.new`, file);
}
