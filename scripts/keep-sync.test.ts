// The sync itself, run for one round against this run's own Firestore emulator, with a made-up
// home folder and a stand-in for the helper that talks to Google.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { promisify } from 'node:util';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { lookEvery, writeAccount } from './keep-account.ts';

let emulators: Awaited<ReturnType<typeof startEmulators>>;
before(async () => { emulators = await startEmulators(); }, { timeout: 180_000 });
after(() => emulators?.stop());

const account = { email: 'julia-keep@julia-test.invalid', token: 'made-up' };

/** What one round logs as its failure, for a home folder set up by `prepare`. */
async function failureOfOneRound(prepare: (home: string) => void) {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  try {
    prepare(home);
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'keep-sync.ts'), '--once'], {
      // Nothing else of this server's: no 1Password on the PATH, so no event leaves it.
      env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', JULIA_KEEP_EMULATOR: emulators.env.FIRESTORE_EMULATOR_HOST, JULIA_KEEP_PROJECT: emulators.stack.projectId },
      timeout: 60_000,
    });
    return JSON.parse(stdout.split('\n').find(line => line.startsWith('{'))!).code as string;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('before anybody has signed in, the sync says so and looks once a minute', async () => {
  assert.equal(await failureOfOneRound(() => {}), 'not-signed-in');
  assert.equal(lookEvery(undefined), 60_000);
});

test('a sign-in Google refuses is reported as rejected, and a new one is looked for at once', async () => {
  const code = await failureOfOneRound(home => {
    writeAccount(account, join(home, '.local/state/julia-keep/master-token'));
    const python = join(home, '.local/share/julia-keep-sync/venv/bin/python');
    mkdirSync(dirname(python), { recursive: true });
    writeFileSync(python, '#!/bin/sh\ncat >/dev/null\necho \'{"error":"rejected"}\'\n');
    chmodSync(python, 0o755);
  });
  assert.equal(code, 'rejected');
  assert.equal(lookEvery(account), 5_000);
});
