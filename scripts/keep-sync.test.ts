// What the sync calls a sign-in that is missing or refused, and how often it looks for a new one.
// The first case runs the sync itself for one round, against this run's own Firestore emulator.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { promisify } from 'node:util';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { lookEvery } from './keep-account.ts';
import { KeepError } from './keep-helper.ts';
import { failureOf } from './keep-report.ts';

let emulators: Awaited<ReturnType<typeof startEmulators>>;
before(async () => { emulators = await startEmulators(); }, { timeout: 180_000 });
after(() => emulators?.stop());

test('before anybody has signed in, the sync says so and looks once a minute', async () => {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'keep-sync.ts'), '--once'], {
      // An empty home holds no sign-in, and this PATH no 1Password, so no event leaves the server.
      env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', JULIA_KEEP_EMULATOR: emulators.env.FIRESTORE_EMULATOR_HOST, JULIA_KEEP_PROJECT: emulators.stack.projectId },
      timeout: 60_000,
    });
    assert.equal(JSON.parse(stdout.split('\n').find(line => line.startsWith('{'))!).code, 'not-signed-in');
    assert.equal(lookEvery(undefined), 60_000);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a refused sign-in is still rejected, and a new one is looked for every 5 seconds', () => {
  assert.deepEqual(failureOf(new KeepError('rejected')), { problem: 'rejected', needsPerson: true });
  assert.equal(lookEvery({ email: 'a@b.test', token: 'made-up' }), 5_000);
});
