// The test site's Vercel login: the one operation that ends it, and the record of what it still owes
// (JUL-511). scripts/setup-test-vercel.ts calls it, and so do a systemd timer and the next server
// start, which run a copy of this file kept outside the checkout: it imports nothing from the repository.
//
//   node <the copy> <record>      what the timer and the server start run
//
// The record holds no credential. The login itself is in the user's runtime folder, which a restart
// empties. Every command that can use it runs in one systemd slice, under a time limit that takes
// its children with it.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type Session = {
  /** Names the slice and the units. */
  name: string;
  vercel: string; project: string; teamId: string;
  folder: string; record: string; script: string; units: string; hookFile: string;
  /** All in milliseconds since 1970, counted from the sitting's one start. */
  loginBy: number; setupBy: number; cleanupBy: number; retries: number[];
  /** Seconds one cleanup command may take, and the seconds a stopped command has to go. */
  limit: number; grace: number;
  /** Set before the repository is connected, and cleared when setup accepts it or it is seen to be gone. */
  disconnectDue: boolean;
  /** Set when a cleanup starts: setup writes nothing more. */
  closing: boolean;
  /** The login is gone and the repository may still be linked: a person has to look. */
  unresolved: boolean;
  /** Where to report, for `pnpm observe`. Left out, only the journal is told. */
  axiom?: { dataset: string; test?: boolean };
};

export type Outcome = 'done' | 'pending' | 'unresolved';

export function readSession(file: string): Session | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Session;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function saveSession(session: Session): void {
  mkdirSync(dirname(session.record), { recursive: true, mode: 0o700 });
  writeFileSync(`${session.record}.new`, JSON.stringify(session), { mode: 0o600 });
  renameSync(`${session.record}.new`, session.record);
}

/**
 * What systemd runs when a login's unit stops. A login that did not end well and in time, one that
 * wrote its file while being cut off too, is logged out if that is quick and deleted either way. It
 * runs whether or not anything is still waiting for the login.
 */
const endLateLogin = ({ vercel, folder, grace }: Session) => `--property=ExecStopPost=/bin/sh -c 'test "$$SERVICE_RESULT" = success || { timeout -k ${grace * 0.2} ${grace * 0.6} "$$0" logout --non-interactive --global-config "$$1" >/dev/null 2>&1; rm -rf -- "$$1"; }' "${vercel}" "${folder}"`;

/** One Vercel CLI command on that login, cut off with its children after `seconds` and the grace. */
export function command(session: Session, args: string[], { seconds, input, show }: { seconds: number; input?: string; show?: boolean }) {
  return spawnSync('systemd-run', [
    '--user', '--wait', '--pipe', '--collect', '--quiet', `--slice=${session.name}.slice`,
    `--property=RuntimeMaxSec=${seconds}`, `--property=TimeoutStopSec=${session.grace}`,
    ...(args[0] === 'login' ? [endLateLogin(session)] : []),
    `--working-directory=${dirname(session.record)}`, `--setenv=PATH=${process.env.PATH}`,
    session.vercel, ...args, '--global-config', session.folder, ...(show ? [] : ['--non-interactive']),
  ], { input, encoding: 'utf8', maxBuffer: 20_000_000, stdio: show ? ['ignore', 'inherit', 'inherit'] : ['pipe', 'pipe', 'pipe'] });
}

const systemctl = (...args: string[]) => spawnSync('systemctl', ['--user', ...args], { stdio: 'ignore' }).status === 0;

/** Says a failure in the journal and to `pnpm observe`. Every message is worded here. */
async function report(session: Session, message: string): Promise<void> {
  console.error(`test site login: ${message}`);
  if (!session.axiom) return;
  try {
    const token = execFileSync('op', ['item', 'get', 'Julia Axiom', '--vault', 'Moneypenny', '--fields', 'AXIOM_TOKEN', '--reveal'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const event = { event: 'julia-next.delivery', _time: new Date().toISOString(), stage: 'test-site-cleanup', outcome: 'failed', ...(session.axiom.test ? { test: 'yes' } : {}) };
    const sent = await fetch(`https://api.axiom.co/v1/datasets/${encodeURIComponent(session.axiom.dataset)}/ingest`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify([event]), signal: AbortSignal.timeout(10_000),
    });
    if (!sent.ok) throw new Error('refused');
  } catch {
    console.error('Could not send the failure to Axiom');
  }
}

const unitFiles = ({ units, name }: Session) => [join(units, `${name}.service`), join(units, `${name}.timer`)];

/** Stops the timer and the start-up run. The record stays. */
function stopUnits(session: Session): void {
  systemctl('stop', `${session.name}.timer`);
  systemctl('disable', `${session.name}.service`);
}

/** Everything the sitting left but the login, which is already gone. */
export function forget(session: Session): void {
  stopUnits(session);
  for (const file of [...unitFiles(session), session.script, session.record]) rmSync(file, { force: true });
  systemctl('daemon-reload');
}

/** Whether the repository is off the test project: told to go, or seen to have no link. */
function disconnected(session: Session): boolean {
  const seconds = session.limit;
  if (command(session, ['git', 'disconnect', '--project', session.project, '--scope', session.teamId, '--yes'], { seconds }).status === 0) return true;
  const read = command(session, ['api', `/v9/projects/${session.project}?teamId=${session.teamId}`, '-X', 'GET', '--raw'], { seconds });
  if (read.status !== 0) return false;
  try {
    const project = JSON.parse(read.stdout);
    return Boolean(project.id) && !project.link;
  } catch {
    return false;
  }
}

/**
 * Ends the sitting as far as it can be ended now. `pending`: the login is kept for another try.
 * `unresolved`: the login is deleted and the repository may still be linked.
 */
export async function cleanup(record: string): Promise<Outcome> {
  const session = readSession(record);
  if (!session) return 'done';
  // Nothing writes after this, and nothing already writing carries on.
  session.closing = true;
  saveSession(session);
  systemctl('kill', '--signal=KILL', `${session.name}.slice`);

  const over = Date.now() >= session.cleanupBy;
  const there = existsSync(session.folder);
  if (over || !there) {
    // Before any network call, so that nothing can delay it.
    rmSync(session.folder, { recursive: true, force: true });
    if (session.disconnectDue) {
      session.unresolved = true;
      saveSession(session);
      stopUnits(session);
      await report(session, `the login is deleted and ${session.project} may still be linked to the repository: disconnect it on vercel.com, then run node scripts/setup-test-vercel.ts --disconnected`);
      return 'unresolved';
    }
    if (there) await report(session, 'the login was deleted at its deadline without a confirmed logout: end the session at vercel.com/account/tokens');
    forget(session);
    return 'done';
  }

  const offIfDue = async () => {
    if (!session.disconnectDue) return true;
    if (!disconnected(session)) {
      await report(session, `${session.project} is still linked to the repository, or that could not be checked: the login is kept and it is tried again`);
      return false;
    }
    session.disconnectDue = false;
    saveSession(session);
    rmSync(session.hookFile, { force: true });
    return true;
  };
  if (!await offIfDue()) return 'pending';
  const seconds = session.limit;
  const out = command(session, ['logout'], { seconds }).status === 0 && command(session, ['whoami'], { seconds }).status !== 0;
  if (!out) {
    // A logout that cannot be confirmed fails the sitting, so the link does not stay either.
    session.disconnectDue = true;
    saveSession(session);
    await report(session, 'the logout could not be confirmed: the login is kept and it is tried again');
    await offIfDue();
    return 'pending';
  }
  rmSync(session.folder, { recursive: true, force: true });
  forget(session);
  return 'done';
}

// Rounded up: a run that fired before the deadline would keep the login, with no run after it.
const calendar = (time: number) => `${new Date(Math.ceil(time / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC`;

/**
 * Arms the cleanup before there is a login: the timer for the retries and the deadline, and a
 * service that the next server start runs. Answers whether both are in place.
 */
export function armCleanup(session: Session): boolean {
  saveSession(session);
  copyFileSync(import.meta.filename, session.script);
  chmodSync(session.script, 0o600);
  mkdirSync(session.units, { recursive: true });
  const [service, timer] = unitFiles(session);
  writeFileSync(service, [
    '[Unit]', 'Description=Ends the test site\'s Vercel login (JUL-511)',
    '[Service]', 'Type=oneshot', 'TimeoutStartSec=4min', `Environment="PATH=${process.env.PATH}"`,
    `ExecStart="${process.execPath}" "${session.script}" "${session.record}"`,
    '[Install]', 'WantedBy=default.target', '',
  ].join('\n'));
  writeFileSync(timer, [
    '[Unit]', 'Description=Ends the test site\'s Vercel login in time (JUL-511)',
    '[Timer]', ...[...session.retries, session.cleanupBy].map(time => `OnCalendar=${calendar(time)}`), 'AccuracySec=1s', '',
  ].join('\n'));
  return systemctl('daemon-reload') && systemctl('enable', `${session.name}.service`) && systemctl('restart', `${session.name}.timer`)
    && systemctl('is-active', '--quiet', `${session.name}.timer`) && systemctl('is-enabled', '--quiet', `${session.name}.service`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  cleanup(process.argv[2]).then(outcome => {
    console.log(`test site login: ${outcome}`);
    if (outcome !== 'done') process.exitCode = 1;
  });
}
