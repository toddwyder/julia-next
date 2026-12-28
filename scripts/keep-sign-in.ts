// The one step only the owner can do, done once (and again if Google ever turns the sync away):
// turns the one-time sign-in code from their browser into the Google master token and keeps it in
// the 1Password item "Google Keep" (Moneypenny). The token is never printed or written to a file.
//
//   pnpm keep-sign-in --email-file <f> --code-file <f> --writer-file <f>
//
// Each file holds one value (the private card fills them). The writer is a short-lived 1Password
// service account token that may write to Moneypenny: this server's own may only read. Delete the
// three files afterwards, and that service account in 1Password.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { askKeep, deviceFor } from './keep-helper.ts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter(arg => arg !== '--'),
  options: { 'email-file': { type: 'string' }, 'code-file': { type: 'string' }, 'writer-file': { type: 'string' } },
});
const read = (name: keyof typeof values) => {
  const file = values[name];
  if (!file) throw new Error(`give --${name}`);
  return readFileSync(file, 'utf8').trim();
};

const email = read('email-file');
const code = read('code-file');
const env = { ...process.env, OP_SERVICE_ACCOUNT_TOKEN: read('writer-file') };
const { token } = await askKeep<{ token: string }>({ op: 'sign-in', email, code, device: deviceFor(email) });

// The values go to `op` on its input, never as arguments, which other processes can read.
const item = JSON.stringify({
  title: 'Google Keep', category: 'SECURE_NOTE',
  fields: [
    { id: 'email', label: 'email', type: 'STRING', value: email },
    { id: 'master_token', label: 'master_token', type: 'CONCEALED', value: token },
  ],
});
const op = (args: string[], input?: string) => execFileSync('op', args, { env, input, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8' });
let exists = true;
try {
  op(['item', 'get', 'Google Keep', '--vault', 'Moneypenny', '--format', 'json']);
} catch {
  exists = false;
}
try {
  if (exists) op(['item', 'edit', 'Google Keep', '--vault', 'Moneypenny'], item);
  else op(['item', 'create', '--vault', 'Moneypenny', '-'], item);
} catch {
  // The error could quote the item.
  throw new Error('1Password did not save the item. Is the writer allowed to write to Moneypenny? Sign in again: a code works once.');
}
console.log('Saved to the 1Password item "Google Keep". Now run: pnpm install-keep-sync');
