// `pnpm -s backup-copy` sends the newest household backup to a private GitHub repository used for
// nothing else, so that the recipes outlive this server. Run it after `pnpm -s backup`, always with `-s`.
//
//   pnpm -s backup-copy                               the newest file in ~/.local/state/julia-backups
//   pnpm -s backup-copy --file <path>                 that backup file
//   pnpm -s backup-copy --fetch --out <path>          the newest copy, back from GitHub
//   pnpm -s backup-copy --fetch <name> --out <path>   the copy of that name
//   pnpm -s backup-copy --accept-hand-change          send although the branch was changed by hand
//   ... --repo <owner/name> --branch <name>           a practice place; its events are marked as tests
//
// Nothing is sent unless GitHub says moments before that the repository is private, and only a file
// that passes the backup's own checks is sent: its hash and schema, at least one recipe, the member list
// and documents that can all be restored. When the newest file in the folder fails them, the newest that
// passes is sent and the run is `failed`. The repository keeps 7 daily and 4 weekly copies, in
// one commit with no parent, so it cannot grow without end. A copy is dropped by that rule alone:
// what is missing from this server's folder stays on GitHub. No file there is replaced.
//
// Whoever else is invited to the repository can write to it (GitHub has no read-only invitation for
// a personal account's repository). After a change by hand every send is refused: look at what
// changed, put back what should not have gone, then run once with --accept-hand-change, which keeps
// what the branch holds then and adds to it.
//
// Exit codes: 0 the copy is there and was backed up within 26 hours. 1 refused, nothing sent.
// 2 failed. 3 the copy is there, but it was backed up over 26 hours ago. The last line is JSON.
//
// `pnpm observe` shows `julia-next.backup-copy` with outcome ok, refused, failed or stale (all but
// ok also go to Sentry), and reads GitHub to say when the newest copy there is over 26 hours old.
// JULIA_BACKUP_COPY_TEST=1 marks the events as tests.
//
// Getting the recipes back with this server gone: sign in to GitHub as the repository's owner,
// download a julia-*.json from it, and `pnpm -s restore <file> --project <id>` (scripts/restore.ts).
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { captureApplicationError, sendAxiomEvent } from '../lib/delivery-events.ts';
import { testTag } from '../lib/test-events.ts';
import { BRANCH, DAILY, fetchCopy, githubToken, REPOSITORY, send, STALE_AFTER, Stopped, type GitHub, type Place } from './backup-copy-github.ts';
import { BACKUP_FOLDER, checkDocuments, insideCheckout, parseBackup, recipeCount, type Backup } from './backup-format.ts';
import { HOUSEHOLD_PROJECT } from './backup-firestore.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { keptKey } from './observe-read.ts';

const USAGE = 'usage: pnpm -s backup-copy [--file <path>] [--repo <owner/name>] [--branch <name>] [--accept-hand-change]  |  pnpm -s backup-copy --fetch [<name>] --out <path>';
const CHECKOUT = join(import.meta.dirname, '..');

export type Result = { outcome: 'ok' | 'stale' | 'refused' | 'failed'; message: string; file?: string; bytes?: number; capturedAt?: string };
const EXIT = { ok: 0, refused: 1, failed: 2, stale: 3 } as const;

/** `passedOver` says what is wrong with a household file newer than this one. */
type Chosen = { name: string; content: Buffer; backup: Backup; passedOver?: string };

/** What `pnpm -s backup` refuses to write, or a restore to take, throws. */
function checkWhole({ project, documents }: Backup): void {
  if (!recipeCount(documents)) throw new Error('It holds no recipes');
  if (!documents.some(document => document.path === 'household/members')) throw new Error('household/members is not in it');
  checkDocuments(documents, project);
}

function readWhole(path: string): Chosen {
  const content = readFileSync(path);
  const backup = parseBackup(content.toString('utf8'));
  checkWhole(backup);
  return { name: basename(path), content, backup };
}

/** A file name's place in order: its day, then the run of that day. */
const place = (name: string) => name.replace(DAILY, (_, day, run = 1) => `${day} ${String(run).padStart(4, '0')}`);

/**
 * The household backup made last, by the time written in it, among those that pass their checks.
 * One that fails them and is newer is named in `passedOver`, or thrown when none passes. A file
 * too damaged to say when it was made is placed by its name.
 */
export function newestLocal(directory: string): Chosen | undefined {
  let newest: Chosen | undefined;
  const failed: { name: string; why: string; capturedAt?: string }[] = [];
  for (const name of readdirSync(directory).filter(name => DAILY.test(name))) {
    let backup: Backup | undefined;
    try {
      const path = join(directory, name);
      if (!lstatSync(path).isFile()) throw new Error('It is not a file');
      const content = readFileSync(path);
      backup = parseBackup(content.toString('utf8'));
      if (backup.project !== HOUSEHOLD_PROJECT) continue;
      checkWhole(backup);
      if (!newest || backup.capturedAt > newest.backup.capturedAt) newest = { name, content, backup };
    } catch (thrown) {
      failed.push({ name, why: (thrown as Error).message, capturedAt: backup?.capturedAt });
    }
  }
  const later = failed.filter(bad => !newest || (bad.capturedAt ? bad.capturedAt > newest.backup.capturedAt : place(bad.name) > place(newest.name)));
  const passedOver = later.map(bad => `${bad.name} failed its checks (${bad.why})`).join('; ');
  if (!passedOver) return newest;
  if (!newest) throw new Error(passedOver);
  return { ...newest, passedOver };
}

/** Sends one backup and says how it went. Never throws. */
export async function copy(github: () => Promise<GitHub>, place: Place, choose: () => Chosen | undefined, now = Date.now(), acceptHandChange = false): Promise<Result> {
  try {
    let chosen: Chosen | undefined;
    try {
      chosen = choose();
    } catch (thrown) {
      throw new Stopped('refused', `That file cannot be sent: ${(thrown as Error).message}`);
    }
    if (!chosen) throw new Stopped('failed', 'There is no household backup to send');
    const { content, backup } = chosen;
    const household = place.repository === REPOSITORY && place.branch === BRANCH;
    if (household && backup.project !== HOUSEHOLD_PROJECT) throw new Stopped('refused', 'Only the household\'s backups go where the household\'s copies are');
    // The name says the day, whatever the file was called.
    const name = DAILY.test(chosen.name) ? chosen.name : `julia-${backup.capturedAt.slice(0, 10)}.json`;
    const file = await send(await github(), place, { name, content, capturedAt: backup.capturedAt }, acceptHandChange);
    const sent = { file, bytes: content.length, capturedAt: backup.capturedAt };
    if (chosen.passedOver) return { outcome: 'failed', message: `${chosen.passedOver}. The older ${file} is on GitHub`, ...sent };
    const stale = now - Date.parse(backup.capturedAt) > STALE_AFTER;
    return {
      outcome: stale ? 'stale' : 'ok',
      message: stale ? `${file} is on GitHub, but it was backed up over ${STALE_AFTER / 3_600_000} hours ago` : `${file} is on GitHub`,
      ...sent,
    };
  } catch (thrown) {
    return thrown instanceof Stopped ? { outcome: thrown.outcome, message: thrown.message } : { outcome: 'failed', message: (thrown as Error).message };
  }
}

type Env = Record<string, string | undefined>;
type Senders = { axiom?: typeof sendAxiomEvent; sentry?: typeof captureApplicationError };

/** Every run goes to Axiom; anything but ok also goes to Sentry. Never throws. */
export async function report({ outcome }: Result, env: Env, { axiom = sendAxiomEvent, sentry = captureApplicationError }: Senders = {}): Promise<string> {
  const event = await axiom('julia-next.backup-copy', ['action', 'outcome', 'test'], { action: 'copy', outcome, ...testTag(env) }, { env });
  if (outcome === 'ok') return `Axiom ${event.status}`;
  const error = await sentry(new Error(`julia-next: backup copy ${outcome}`), { routePath: 'scripts/backup-copy', routeType: 'script' }, { env });
  return `Axiom ${event.status}, Sentry ${error.status}`;
}

async function eventEnv(test: boolean): Promise<Env> {
  const optional = (item: string, field: string) => keptKey(item, field).catch(() => undefined);
  return {
    AXIOM_TOKEN: await optional('Julia Axiom', 'AXIOM_TOKEN'),
    AXIOM_DATASET,
    NEXT_PUBLIC_SENTRY_DSN: await optional('Julia Sentry', 'NEXT_PUBLIC_SENTRY_DSN'),
    VERCEL_ENV: test ? 'development' : 'production',
  };
}

async function main(args: string[]): Promise<number> {
  let asked;
  try {
    asked = parseArgs({
      args: args.filter(arg => arg !== '--'),
      options: { file: { type: 'string' }, repo: { type: 'string' }, branch: { type: 'string' }, fetch: { type: 'boolean' }, out: { type: 'string' }, 'accept-hand-change': { type: 'boolean' } },
      allowPositionals: true,
    });
    const { values, positionals } = asked;
    if (values.fetch ? !values.out || values.file !== undefined || positionals.length > 1 : values.out !== undefined || positionals.length) throw new Error(USAGE);
    if (values.out && insideCheckout(values.out, CHECKOUT)) throw new Error('A backup is never written inside this repository');
  } catch (thrown) {
    console.error(`${(thrown as Error).message}\n${USAGE}`);
    return 1;
  }
  const { values, positionals } = asked;
  const place = { repository: values.repo ?? REPOSITORY, branch: values.branch ?? BRANCH };
  const github = async () => ({ token: await githubToken() });
  if (values.fetch) {
    try {
      const { name, content } = await fetchCopy(await github(), place, positionals[0]);
      parseBackup(content.toString('utf8'));
      writeFileSync(resolve(values.out!), content, { mode: 0o600, flag: 'wx' });
      console.log(`Fetched ${name}, ${content.length} bytes, to ${resolve(values.out!)}`);
      return 0;
    } catch (thrown) {
      console.error(`Nothing was fetched: ${(thrown as Error).message}`);
      return 2;
    }
  }
  const choose = () => (values.file ? readWhole(resolve(values.file)) : newestLocal(join(homedir(), ...BACKUP_FOLDER)));
  const result = await copy(github, place, choose, Date.now(), values['accept-hand-change'] ?? false);
  console.log(result.message);
  const test = process.env.JULIA_BACKUP_COPY_TEST === '1' || values.repo !== undefined || values.branch !== undefined;
  console.log(`Reported: ${await report(result, await eventEnv(test)).catch(() => 'nothing, the report could not be made')}`);
  const { message: _message, ...said } = result;
  console.log(JSON.stringify({ exit: EXIT[result.outcome], ...said }));
  return EXIT[result.outcome];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
