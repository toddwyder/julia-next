import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { armCleanup, command, forget, saveSession } from './test-site-login.ts';
import { pause, sitting, skip } from './test-site-sitting.ts';

// These run on real systemd. The command on the login is a dummy made to stall or fail, and the
// login folder is a dummy: what is checked is what the cleanup does about them.

const LINKED = `case "$1" in api) echo '{"id":"p","link":{"type":"github"}}';;`;

test('a login that ignores TERM is ended in its time, and so is the child that would write a credential late', { skip }, async t => {
  const { session } = sitting(t, 'trap "" TERM; (sleep 6; echo late > $at/login/late) & sleep 30');
  const started = Date.now();
  assert.notEqual(command(session, ['login'], { seconds: 2 }).status, 0);
  assert.ok(Date.now() - started < 6000, 'the login outlived its limit and grace');
  await pause(7000);
  assert.equal(existsSync(join(session.folder, 'late')), false);
});

for (const [how, end] of [['exits well', 'exit 0'], ['has to be killed', 'sleep 30']]) {
  test(`a login that writes its file while being cut off and ${how} leaves no login behind`, { skip }, t => {
    const { session, ran } = sitting(t, `case "$1" in login) trap "" TERM; sleep 2.3; echo late > $at/login/auth.json; ${end};; esac`, { grace: 2 });
    assert.notEqual(command(session, ['login'], { seconds: 2 }).status, 0);
    assert.equal(existsSync(join(session.folder, 'auth.json')), false);
    assert.ok(ran().includes('logout --non-interactive'), ran().join());
  });
}

test('the logout of a late login prints nothing where the login is shown', { skip }, t => {
  const { session } = sitting(t, 'case "$1" in login) exit 1;; logout) echo DUMMY-SAID; echo DUMMY-SAID >&2;; esac', { grace: 2 });
  // As setup runs it: the login's output goes to whoever is watching.
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { command } from './scripts/test-site-login.ts';
     command(${JSON.stringify(session)}, ['login'], { seconds: 5, show: true });`], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout + run.stderr, /DUMMY-SAID/);
});

test('a login that ends well and in time is kept', { skip }, t => {
  const { session, ran } = sitting(t, 'exit 0');
  assert.equal(command(session, ['login'], { seconds: 5 }).status, 0);
  assert.equal(existsSync(join(session.folder, 'auth.json')), true);
  assert.equal(ran().length, 1);
});

test('at the deadline the login is deleted before any command, however they stall, and the link stays on record', { skip }, t => {
  const { session, ran, run, now } = sitting(t, 'trap "" TERM; sleep 30', { disconnectDue: true, cleanupBy: Date.now() - 1 });
  const started = Date.now();
  const { outcome, said } = run();
  assert.equal(outcome, 'unresolved');
  assert.ok(Date.now() - started < 5000);
  assert.equal(existsSync(session.folder), false);
  assert.deepEqual(ran(), []);
  assert.equal(now().unresolved, true);
  assert.match(said, /may still be linked to the repository: disconnect it on vercel\.com/);
});

test('before the deadline, stalled commands are cut off and the login is kept to try again', { skip }, t => {
  const { session, run, now } = sitting(t, 'trap "" TERM; sleep 30', { disconnectDue: true });
  const started = Date.now();
  assert.equal(run().outcome, 'pending');
  assert.ok(Date.now() - started < 12_000);
  assert.equal(existsSync(join(session.folder, 'auth.json')), true);
  assert.equal(now().disconnectDue, true);
});

test('a failed disconnect is said, keeps the login, and the next try disconnects before it logs out', { skip }, t => {
  const { session, ran, run, now } = sitting(t,
    `${LINKED} git) [ -e $at/once ] && exit 0; touch $at/once; exit 1;; whoami) exit 1;; esac`, { disconnectDue: true });
  const first = run();
  assert.equal(first.outcome, 'pending');
  assert.match(first.said, /still linked to the repository, or that could not be checked/);
  assert.equal(existsSync(join(session.folder, 'auth.json')), true);
  assert.equal(now().disconnectDue, true);
  assert.deepEqual(ran(), ['git disconnect', 'api /v9/projects/a-test-project?teamId=a-team']);
  assert.equal(run().outcome, 'done');
  assert.deepEqual(ran().slice(2), ['git disconnect', 'logout --global-config', 'whoami --global-config']);
  assert.equal(existsSync(session.folder), false);
  assert.equal(existsSync(session.record), false);
});

test('when every disconnect fails, the deadline deletes the login and leaves the link visibly unresolved', { skip }, t => {
  const { session, run, now } = sitting(t, `${LINKED} *) exit 1;; esac`, { disconnectDue: true });
  assert.equal(run().outcome, 'pending');
  assert.equal(run().outcome, 'pending');
  saveSession({ ...now(), cleanupBy: Date.now() - 1 });
  assert.equal(run().outcome, 'unresolved');
  assert.equal(existsSync(session.folder), false);
  assert.equal(now().unresolved, true);
});

test('a restart has emptied the login, and what is still owed is said', { skip }, t => {
  const { session, ran, run } = sitting(t, 'exit 0', { disconnectDue: true });
  rmSync(session.folder, { recursive: true });
  const { outcome, said } = run();
  assert.equal(outcome, 'unresolved');
  assert.match(said, /may still be linked/);
  assert.deepEqual(ran(), []);
});

test('the timer itself runs the cleanup: it retries, and at the deadline the login is gone', { skip }, async t => {
  const soon = (seconds: number) => Date.now() + seconds * 1000;
  const units = join(homedir(), '.config/systemd/user');
  const retried = sitting(t, `${LINKED} git) [ -e $at/once ] && exit 0; touch $at/once; exit 1;; whoami) exit 1;; esac`,
    { disconnectDue: true, units, retries: [soon(3), soon(9)], cleanupBy: soon(60) });
  const failing = sitting(t, `${LINKED} *) exit 1;; esac`, { disconnectDue: true, units, retries: [soon(3)], cleanupBy: soon(9) });
  t.after(() => { forget(retried.session); forget(failing.session); });
  for (const { session } of [retried, failing]) {
    assert.equal(armCleanup(session), true);
    // No run is set before its time: one just ahead of the deadline would keep the login for good.
    const set = [...readFileSync(join(units, `${session.name}.timer`), 'utf8').matchAll(/^OnCalendar=(.+) UTC$/gm)].map(match => Date.parse(`${match[1].replace(' ', 'T')}Z`));
    [...session.retries, session.cleanupBy].forEach((time, index) => assert.ok(set[index] >= time && set[index] < time + 1000));
    // Enabled for the next server start as well as timed.
    assert.match(readFileSync(join(units, `${session.name}.service`), 'utf8'), /^WantedBy=default\.target$/m);
  }
  await pause(16_000);
  assert.equal(existsSync(retried.session.record), false);
  assert.equal(existsSync(retried.session.folder), false);
  assert.equal(existsSync(failing.session.folder), false);
  assert.equal(failing.now().unresolved, true);
});
