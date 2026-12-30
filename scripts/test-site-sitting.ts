// A sitting of the test site's login for its tests: a dummy command on a dummy login, on real systemd.
import type { TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { scratchDir } from './scratch-dir.mjs';
import { readSession, saveSession } from './test-site-login.ts';
import type { Session } from './test-site-login.ts';

// These run on real systemd. The command on the login is a dummy made to stall or fail, and the
// login folder is a dummy: what is checked is what the cleanup does about them.
/** Why a test that needs user systemd is skipped, or false. */
const SYSTEMD = spawnSync('systemd-run', ['--user', '--wait', '--quiet', '--collect', 'true']).status === 0;
export const skip = SYSTEMD ? false : 'there is no user systemd here';
export const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
let sittings = 0;

/** A sitting with a login in it, whose command runs `body` with its arguments in "$*". */
export function sitting(t: TestContext, body: string, changes: Partial<Session> = {}) {
  mkdirSync(scratchDir, { recursive: true });
  const at = mkdtempSync(join(scratchDir, 'test-site-login-'));
  sittings += 1;
  const log = join(at, 'ran');
  const login = join(at, 'login');
  const vercel = join(at, 'command');
  mkdirSync(login);
  writeFileSync(join(login, 'auth.json'), '{}');
  writeFileSync(log, '');
  writeFileSync(vercel, `#!/bin/sh\necho "$*" >> ${log}\nat=${at}\n${body}\n`);
  chmodSync(vercel, 0o700);
  const later = Date.now() + 3_600_000;
  const session: Session = {
    name: `julia-check-${process.pid}-${sittings}`, vercel, project: 'a-test-project', teamId: 'a-team', folder: login,
    record: join(at, 'session.json'), script: join(at, 'cleanup.mts'), units: join(at, 'units'), hookFile: join(at, 'hook'),
    loginBy: later, setupBy: later, cleanupBy: later, retries: [], limit: 2, grace: 1,
    disconnectDue: false, closing: false, unresolved: false, ...changes,
  };
  saveSession(session);
  t.after(() => {
    for (const [verb, unit] of [['stop', 'slice'], ['reset-failed', 'service']]) spawnSync('systemctl', ['--user', verb, `${session.name}.${unit}`]);
    rmSync(at, { recursive: true, force: true });
  });
  const ran = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => line.split(' ').slice(0, 2).join(' '));
  /** As the timer and the next start run it. */
  const run = () => {
    const done = spawnSync(process.execPath, [join(import.meta.dirname, 'test-site-login.ts'), session.record], { encoding: 'utf8' });
    return { outcome: /^test site login: (\w+)$/m.exec(done.stdout)?.[1], said: done.stderr };
  };
  return { at, session, ran, run, now: () => readSession(session.record)! };
}
