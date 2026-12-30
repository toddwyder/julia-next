import { test } from 'node:test';
import assert from 'node:assert/strict';

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { scratchDir } from './scratch-dir.mjs';
import { environment, timedLogout } from './setup-test-vercel.ts';

test('the test project gets production settings only, and secrets are stored unreadable', () => {
  assert.deepEqual(environment([{ key: 'A', value: '1' }, { key: 'B', value: '2', secret: true }]), [
    { key: 'A', value: '1', type: 'plain', target: ['production'] },
    { key: 'B', value: '2', type: 'sensitive', target: ['production'] },
  ]);
});

test('the timer disconnects the repository, logs out and deletes the login, run here as it is written', async t => {
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'logout-timer-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const login = join(folder, 'login');
  mkdirSync(login);
  writeFileSync(join(login, 'auth.json'), '{}');
  const args = timedLogout('/bin/echo', '1h', login);
  const run = spawnSync(args[args.indexOf('/bin/sh')], args.slice(args.indexOf('/bin/sh') + 1), { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^git disconnect --project julia-next-test .*\nlogout /);
  assert.equal(existsSync(login), false);
});
