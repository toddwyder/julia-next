import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readAccount, writeAccount } from './keep-account.ts';

test('the token is kept where only this user can read it, and replaced by a later sign-in', () => {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  const file = join(home, 'julia-keep', 'master-token');
  try {
    assert.equal(readAccount(file), undefined);
    writeAccount({ email: 'a@b.test', token: 'one' }, file);
    writeAccount({ email: 'a@b.test', token: 'two' }, file);
    assert.deepEqual(readAccount(file), { email: 'a@b.test', token: 'two' });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(home, 'julia-keep')).mode & 0o777, 0o700);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
