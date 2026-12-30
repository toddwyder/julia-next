import { test } from 'node:test';
import assert from 'node:assert/strict';

import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { scratchDir } from './scratch-dir.mjs';
import { cleanupScript, environment, hookDeployment, hookId, servesCommit } from './setup-test-vercel.ts';

test('the test project gets production settings only, and secrets are stored unreadable', () => {
  assert.deepEqual(environment([{ key: 'A', value: '1' }, { key: 'B', value: '2', secret: true }]), [
    { key: 'A', value: '1', type: 'plain', target: ['production'] },
    { key: 'B', value: '2', type: 'sensitive', target: ['production'] },
  ]);
});

// The commands below are dummies on PATH, made to stall or fail, and the login folder is a dummy:
// what is checked is what this script does about a command, not what any service answers.
function dummies(t: { after: (done: () => void) => void }, commands: Record<string, string>) {
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'test-site-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = join(folder, 'ran');
  writeFileSync(log, '');
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(folder, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${body}\n`);
    chmodSync(join(folder, name), 0o700);
  }
  const env = { ...process.env, HOME: folder, PATH: `${folder}:${process.env.PATH}` };
  return { folder, env, ran: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

const cleanupIn = (folder: string) => ({
  vercelPath: join(folder, 'vercel'), folder: join(folder, 'login'), units: join(folder, 'units'),
  unit: `julia-test-logout-check-${process.pid}`, script: join(folder, 'cleanup.sh'), limit: '1s',
});

test('a stalled logout or disconnect cannot keep the login, and a login still open is stopped', async t => {
  const { folder, env } = dummies(t, { vercel: 'case "$1" in login) sleep 3; mkdir -p "$3"; echo late > "$3/auth.json";; *) sleep 30;; esac' });
  const cleanup = cleanupIn(folder);
  mkdirSync(cleanup.folder);
  writeFileSync(join(cleanup.folder, 'auth.json'), '{}');
  writeFileSync(cleanup.script, cleanupScript(cleanup));
  const open = spawn(cleanup.vercelPath, ['login', '--global-config', cleanup.folder], { env, stdio: 'ignore' });
  await new Promise(done => setTimeout(done, 300));
  const started = Date.now();
  assert.equal(spawnSync('/bin/sh', [cleanup.script], { env }).status, 0);
  assert.ok(Date.now() - started < 20_000, 'the cleanup waited for a stalled command');
  await new Promise(done => setTimeout(done, 4000));
  open.kill('SIGKILL');
  assert.equal(existsSync(cleanup.folder), false);
  assert.equal(existsSync(cleanup.script), false);
});

test('the cleanup is armed for the deadline and for the next server start, before any login', t => {
  const { folder, env, ran } = dummies(t, { systemctl: 'exit 0' });
  const cleanup = cleanupIn(folder);
  const arm = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { armCleanup } from './scripts/setup-test-vercel.ts'; armCleanup(${JSON.stringify(cleanup)});`], { cwd: join(import.meta.dirname, '..'), env, encoding: 'utf8' });
  assert.equal(arm.status, 0, arm.stderr);
  const service = readFileSync(join(cleanup.units, `${cleanup.unit}.service`), 'utf8');
  assert.match(service, /^WantedBy=default\.target$/m);
  assert.ok(service.includes(`ExecStart=/bin/sh "${cleanup.script}"`));
  assert.match(readFileSync(join(cleanup.units, `${cleanup.unit}.timer`), 'utf8'), /^OnActiveSec=110min$/m);
  assert.ok(ran().includes(`systemctl --user enable ${cleanup.unit}.service`));
  assert.ok(ran().includes(`systemctl --user restart ${cleanup.unit}.timer`));
});

test('only the hook may have made the deployment, and the address has to serve the commit', () => {
  const id = hookId('https://api.vercel.com/v1/integrations/deploy/prj_x/HOOKID?buildCache=false');
  assert.equal(id, 'HOOKID');
  const known = new Set(['old']);
  const mine = { uid: 'new', meta: { deployHookId: id } };
  assert.equal(hookDeployment(known, [{ uid: 'old' }], id), undefined);
  assert.equal(hookDeployment(known, [mine, { uid: 'old' }], id), mine);
  for (const other of [{ uid: 'push' }, { uid: 'push', meta: { deployHookId: 'ANOTHER' } }]) {
    assert.throws(() => hookDeployment(known, [mine, other], id), /the deploy hook did not make/);
  }
  assert.equal(servesCommit('{"status":"ok","commit":"abc"}', 'abc'), true);
  for (const answer of ['{"status":"ok","commit":"old"}', '{"status":"ok"}', 'not json']) assert.equal(servesCommit(answer, 'abc'), false);
});

// Each way the work after connecting can fail, the logout and the deployment count included.
const failures: [string, string, string][] = [
  ['a step fails', "throw new Error('step')", 'exit 0'],
  ['a command after connecting fails', "vercel(['project', 'update'])", 'case "$1" in project) exit 1;; esac'],
  ['the deployment count fails', "execFileSync('false')", 'exit 0'],
  ['the logout fails', 'logout()', 'case "$1" in logout) exit 1;; esac'],
  ['the logout leaves somebody logged in', 'logout()', 'exit 0'],
];
for (const [what, step, body] of failures) {
  test(`after the repository is connected, when ${what}, it is disconnected`, t => {
    const { env, ran } = dummies(t, { vercel: body, systemctl: 'exit 0', pkill: 'exit 0' });
    const run = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { execFileSync } from 'node:child_process';
       import { logout, vercel, whileConnected } from './scripts/setup-test-vercel.ts';
       await whileConnected(async () => { ${step}; });`], { cwd: join(import.meta.dirname, '..'), env, encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout);
    const commands = ran().filter(line => line.startsWith('vercel git')).map(line => line.split(' ').slice(0, 3).join(' '));
    assert.deepEqual(commands, ['vercel git connect', 'vercel git disconnect']);
  });
}
