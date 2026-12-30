import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { environment, hookDeployment, hookId, loginSeconds, newSitting } from './setup-test-vercel.ts';
import { sitting, skip } from './test-site-sitting.ts';

test('the test project gets production settings only, and secrets are stored unreadable', () => {
  assert.deepEqual(environment([{ key: 'A', value: '1' }, { key: 'B', value: '2', secret: true }]), [
    { key: 'A', value: '1', type: 'plain', target: ['production'] },
    { key: 'B', value: '2', type: 'sensitive', target: ['production'] },
  ]);
});

test('only the hook may have made the deployment', () => {
  const id = hookId('https://api.vercel.com/v1/integrations/deploy/prj_x/HOOKID?buildCache=false');
  assert.equal(id, 'HOOKID');
  const known = new Set(['old']);
  const mine = { uid: 'new', meta: { deployHookId: id } };
  assert.equal(hookDeployment(known, [{ uid: 'old' }], id), undefined);
  assert.equal(hookDeployment(known, [mine, { uid: 'old' }], id), mine);
  for (const other of [{ uid: 'push' }, { uid: 'push', meta: { deployHookId: 'ANOTHER' } }]) {
    assert.throws(() => hookDeployment(known, [mine, other], id), /the deploy hook did not make/);
  }
});

test('every time in a sitting counts from its start, and ends within two hours', () => {
  const at = newSitting('vercel', 0);
  const minutes = (time: number) => time / 60_000;
  assert.deepEqual([minutes(at.loginBy), minutes(at.setupBy), at.retries.map(minutes), minutes(at.cleanupBy)], [15, 85, [90, 95, 100, 104], 110]);
  // A run of the cleanup is over before the next is due: four commands and the report.
  assert.ok(4 * (at.limit + at.grace) + 70 < 4 * 60);
});

test('no login, first or retried, can run past the time the sitting gives it', () => {
  const at = newSitting('vercel', 0);
  // The run, its stop and its removal, the last two each a grace long, all fit before `loginBy`.
  for (const now of [0, 600_000, at.loginBy - 12_000]) assert.ok(now + (loginSeconds(at, now) + 2 * at.grace) * 1000 < at.loginBy);
  for (const now of [at.loginBy - 11_000, at.loginBy - 1000, at.loginBy]) assert.throws(() => loginSeconds(at, now), /15 minutes to log in are over/);
});

// What the dummy does, what the work after connecting does, and how the sitting ends.
const failures: [string, string, string, string][] = [
  ['a step fails', 'throw new Error("step")', 'case "$1" in whoami) exit 1;; esac', 'gone'],
  ['a command after connecting fails', 'vercel(["project", "update"], undefined, record)', 'case "$1" in project|whoami) exit 1;; esac', 'gone'],
  ['the logout fails', '', 'case "$1" in logout|whoami) exit 1;; esac', 'kept'],
  ['the logout leaves somebody logged in', '', 'exit 0', 'kept'],
];
for (const [what, work, body, login] of failures) {
  test(`after the repository is connected, when ${what}, it is disconnected`, { skip }, t => {
    const { session, ran } = sitting(t, body);
    const run = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { vercel, whileConnected } from './scripts/setup-test-vercel.ts';
       const record = ${JSON.stringify(session.record)};
       await whileConnected(async () => { ${work}; }, record);`], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout);
    const commands = ran();
    assert.equal(commands[0], 'git connect');
    assert.ok(commands.includes('git disconnect'), commands.join());
    assert.equal(existsSync(session.folder), login === 'kept');
  });
}

test('accepted work keeps the link and ends the sitting', { skip }, t => {
  const { session, ran } = sitting(t, 'case "$1" in whoami) exit 1;; esac');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { whileConnected } from './scripts/setup-test-vercel.ts';
     await whileConnected(async () => {}, ${JSON.stringify(session.record)});`], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(ran(), ['git connect', 'logout --global-config', 'whoami --global-config']);
  assert.equal(existsSync(session.folder), false);
  assert.equal(existsSync(session.record), false);
});
