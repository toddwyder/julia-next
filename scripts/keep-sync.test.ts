// What the sync calls a sign-in that is missing or refused, and how often it looks for a new one.
// Most cases run the sync itself for one round, against this run's own Firestore emulator.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

/** One round of the sync, from an empty home: the `keep-sync` codes it sent. */
async function codes({ status, account, database }: { status?: Record<string, unknown>; account?: string; database?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  const documents = `http://${emulators.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${emulators.stack.projectId}/databases/(default)/documents`;
  try {
    await fetch(`${documents}/keepSync/status`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
    if (status) {
      const fields = Object.fromEntries(Object.entries(status).map(([name, value]) => [name, typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value }]));
      const written = await fetch(`${documents}/keepSync/status`, { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) });
      assert.equal(written.status, 200);
    }
    if (account !== undefined) {
      mkdirSync(join(home, '.local/state/julia-keep'), { recursive: true });
      writeFileSync(join(home, '.local/state/julia-keep/master-token'), account);
    }
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'keep-sync.ts'), '--once'], {
      // This PATH holds no 1Password, so no event leaves the server.
      env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', JULIA_KEEP_EMULATOR: database ?? emulators.env.FIRESTORE_EMULATOR_HOST, JULIA_KEEP_PROJECT: emulators.stack.projectId },
      timeout: 60_000,
    });
    return stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line).code);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const HOURS_AGO = new Date(Date.now() - 5 * 3_600_000).toISOString();

test('before any sign-in was kept, the sync says only that, however long it has waited', async () => {
  assert.deepEqual(await codes(), ['never-signed-in']);
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: true } }), ['never-signed-in']);
  // A code Google refused was never a sign-in.
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: true, codeAt: HOURS_AGO, codeRefused: true } }), ['never-signed-in']);
  assert.equal(lookEvery(undefined), 60_000);
});

test('after a sign-in, a missing one is not-signed-in, and stale is said', async () => {
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: false, lastSyncAt: HOURS_AGO } }), ['not-signed-in', 'stale']);
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: false, codeAt: HOURS_AGO, codeRefused: false } }), ['not-signed-in', 'stale']);
});

test('a sign-in that cannot be read is failed, never never-signed-in', async () => {
  assert.deepEqual(await codes({ account: 'not json' }), ['failed']);
  // Nothing listens here, so whether one was ever kept cannot be read.
  assert.deepEqual(await codes({ database: '127.0.0.1:1' }), ['failed']);
});

test('a refused sign-in is still rejected, and a new one is looked for every 5 seconds', () => {
  assert.deepEqual(failureOf(new KeepError('rejected')), { problem: 'rejected', needsPerson: true });
  assert.equal(lookEvery({ email: 'a@b.test', token: 'made-up' }), 5_000);
});
