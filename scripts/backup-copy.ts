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
// JULIA_BACKUP_COPY_TEST=1 marks the events as tests. After a send, `count` is how many times the
// branch was read before the copy was seen there, over at most 20 seconds (`looks` in the last line).
//
// Getting the recipes back with this server gone: sign in to GitHub as the repository's owner,
// download a julia-*.json from it, and `pnpm -s restore <file> --project <id>` (scripts/restore.ts).
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { captureApplicationError, sendAxiomEvent } from '../lib/delivery-events.ts';
import { testTag } from '../lib/test-events.ts';
import { fetchCopy, githubToken, send, Stopped } from './backup-copy-github.ts';
import { arrived, BRANCH, DAILY, mayGo, pickBackup, REPOSITORY, reportOf, wholeBackup, type Chosen, type Place, type Result } from './backup-copy-plan.ts';
import { BACKUP_FOLDER, insideCheckout, parseBackup } from './backup-format.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { keptKey } from './observe-read.ts';

const USAGE = 'usage: pnpm -s backup-copy [--file <path>] [--repo <owner/name>] [--branch <name>] [--accept-hand-change]  |  pnpm -s backup-copy --fetch [<name>] --out <path>';
const CHECKOUT = join(import.meta.dirname, '..');

const EXIT = { ok: 0, refused: 1, failed: 2, stale: 3 } as const;

/** The household backup of a folder that is to be sent. */
function newestLocal(directory: string): Chosen | undefined {
  return pickBackup(readdirSync(directory).filter(name => DAILY.test(name)).map(name => {
    const path = join(directory, name);
    try {
      if (!lstatSync(path).isFile()) throw new Error('It is not a file');
      return { name, content: readFileSync(path) };
    } catch (thrown) {
      return { name, content: thrown as Error };
    }
  }));
}

/** Sends one backup and says how it went. Never throws. */
async function copy(place: Place, choose: () => Chosen | undefined, acceptHandChange: boolean): Promise<Result & { looks?: number }> {
  try {
    let chosen: Chosen | undefined;
    try {
      chosen = choose();
    } catch (thrown) {
      throw new Stopped('refused', `That file cannot be sent: ${(thrown as Error).message}`);
    }
    if (!chosen) throw new Stopped('failed', 'There is no household backup to send');
    const { content, backup } = chosen;
    if (!mayGo(place, backup.project)) throw new Stopped('refused', 'Only the household\'s backups go where the household\'s copies are');
    // The name says the day, whatever the file was called.
    const name = DAILY.test(chosen.name) ? chosen.name : `julia-${backup.capturedAt.slice(0, 10)}.json`;
    const sent = await send({ token: await githubToken() }, place, { name, content, capturedAt: backup.capturedAt }, acceptHandChange);
    return { ...arrived(chosen, sent.name, Date.now()), looks: sent.looks };
  } catch (thrown) {
    return thrown instanceof Stopped ? { outcome: thrown.outcome, message: thrown.message, looks: thrown.looks } : { outcome: 'failed', message: (thrown as Error).message };
  }
}

type Env = Record<string, string | undefined>;
/** Every run goes to Axiom; anything but ok also goes to Sentry. Never throws. */
async function report({ outcome, looks }: Result & { looks?: number }, env: Env): Promise<string> {
  const { name, fields, error } = reportOf(outcome);
  const event = await sendAxiomEvent(name, ['action', 'outcome', 'count', 'test'], { ...fields, count: looks, ...testTag(env) }, { env });
  if (!error) return `Axiom ${event.status}`;
  const sentry = await captureApplicationError(new Error(error), { routePath: 'scripts/backup-copy', routeType: 'script' }, { env });
  return `Axiom ${event.status}, Sentry ${sentry.status}`;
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
  if (values.fetch) {
    try {
      const { name, content } = await fetchCopy({ token: await githubToken() }, place, positionals[0]);
      parseBackup(content.toString('utf8'));
      writeFileSync(resolve(values.out!), content, { mode: 0o600, flag: 'wx' });
      console.log(`Fetched ${name}, ${content.length} bytes, to ${resolve(values.out!)}`);
      return 0;
    } catch (thrown) {
      console.error(`Nothing was fetched: ${(thrown as Error).message}`);
      return 2;
    }
  }
  const choose = () => (values.file ? wholeBackup(basename(values.file), readFileSync(resolve(values.file))) : newestLocal(join(homedir(), ...BACKUP_FOLDER)));
  const result = await copy(place, choose, values['accept-hand-change'] ?? false);
  console.log(result.message);
  const test = process.env.JULIA_BACKUP_COPY_TEST === '1' || values.repo !== undefined || values.branch !== undefined;
  console.log(`Reported: ${await report(result, await eventEnv(test)).catch(() => 'nothing, the report could not be made')}`);
  const { message: _message, ...said } = result;
  console.log(JSON.stringify({ exit: EXIT[result.outcome], ...said }));
  return EXIT[result.outcome];
}

process.exitCode = await main(process.argv.slice(2));
