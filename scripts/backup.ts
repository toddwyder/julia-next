// `pnpm -s backup` writes everything the household stores into one JSON file. It only reads. Always run it with `-s`,
// so that pnpm adds no lines of its own after the status record.
//
//   pnpm -s backup                    ~/.local/state/julia-backups/julia-YYYY-MM-DD.json (UTC)
//   pnpm -s backup --keep 7           also delete old files there, keeping 7 daily and 4 weekly
//   pnpm -s backup --allow-shrink        save although many recipes are gone since the last backup
//   pnpm -s backup --out <path>          write somewhere else, outside this repository
//   pnpm -s backup --emulator host:port --project <id> --out <path>     a practice project only
//
// Exit codes. The daily morning check runs this and alerts on every code but 0.
//   0  the file is written
//   1  refused: the command was wrong or asked for something not allowed, the file there is not a
//      backup of the same project, or a backup is already running. Nothing is written
//   2  not everything could be read, or the file could not be saved. Nothing is written
//   3  the file is written, but old files were not deleted
//   4  refused because the backup shrank. Nothing is written or deleted
// The last line of output is always JSON: exit and recipes (null when unknown), and when the
// library was read, previousRecipes, documents and file.
//
// The read goes page by page and is not one moment in time: a recipe changed during it may be
// saved as it was before or after.
//
// Refused as shrunk: a file that would replace one with more recipes (always), and a library with
// no recipes or over a fifth fewer than the last backup (unless --allow-shrink).
//
// Kept: every recipe and the household member list. The icons-to-make list is worked out from
// the recipes (lib/missing-icons.js). The daily AI read counts (`usage`) are left out.
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, linkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { BACKUP_FOLDER, backupName, backupText, buildBackup, checkDocuments, insideCheckout, prune, recipeCount, replaceRefusal, shrinkCheck } from './backup-format.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, readDatabase } from './backup-firestore.ts';
import { AlreadyRunning, lock, LOCK_NAME } from './backup-lock.ts';

const USAGE = 'usage: pnpm -s backup [--keep 7] [--allow-shrink] [--out <path>] [--emulator host:port --project <id> --out <path>]';
const CHECKOUT = join(import.meta.dirname, '..');
const HOME_FOLDER = join(homedir(), ...BACKUP_FOLDER);
const place = (path: string) => (existsSync(path) ? realpathSync(path) : resolve(path));

function options(args: string[]) {
  const { values } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: { out: { type: 'string' }, keep: { type: 'string' }, project: { type: 'string' }, emulator: { type: 'string' }, 'allow-shrink': { type: 'boolean' } },
  });
  const project = projectId(values.project ?? HOUSEHOLD_PROJECT);
  // The default files are the household's own; a practice run must not replace one.
  if ((values.emulator !== undefined || project !== HOUSEHOLD_PROJECT) && !values.out) throw new Error('Give --out: the default folder holds only the household backups');
  if (values.emulator !== undefined && project === HOUSEHOLD_PROJECT) throw new Error('--emulator needs --project with a practice project: its file must not pass for a household backup');
  if (project !== HOUSEHOLD_PROJECT && values.out && place(dirname(resolve(values.out))) === place(HOME_FOLDER)) throw new Error('The default folder holds only the household backups');
  if (values.keep !== undefined && !/^[1-9]\d*$/.test(values.keep)) throw new Error('--keep takes the number of daily backups to keep');
  if (values.keep !== undefined && values.out !== undefined) throw new Error('--keep deletes only from the default folder, so it cannot go with --out');
  if (insideCheckout(values.out ?? join(HOME_FOLDER, 'any'), CHECKOUT)) throw new Error('A backup is never written inside this repository');
  if (values.out !== undefined && basename(resolve(values.out)).startsWith(LOCK_NAME)) throw new Error(`A name starting ${LOCK_NAME} is for the lock, not for a backup`);
  return { ...values, project, keep: values.keep === undefined ? undefined : Number(values.keep) };
}

/**
 * Whole or not at all, readable by this user alone. Where there was no file, none is replaced,
 * even one that appeared since the check.
 */
function save(path: string, text: string, replacing: boolean) {
  const draft = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(draft, text, { mode: 0o600, flag: 'wx' });
    chmodSync(draft, 0o600);
    if (replacing) renameSync(draft, path);
    else linkSync(draft, path);
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Why nothing may be written at `path`, if nothing may. Looked at before the lock and again under it. */
function unfit(path: string, project: string): string | undefined {
  const folder = statSync(dirname(path), { throwIfNoEntry: false });
  if (folder && folder.mode & 0o022) return `Others can write to ${dirname(path)}. Run chmod 700 on it`;
  return replaceRefusal(path, project);
}

type Report = { recipes: number | null; previousRecipes?: number | null; documents?: number; file?: string };

async function main(args: string[]): Promise<number> {
  const report: Report = { recipes: null };
  let exit: number;
  try {
    exit = await run(options(args), report);
  } catch (thrown) {
    console.error(`${(thrown as Error).message}\n${USAGE}`);
    exit = 1;
  }
  console.log(JSON.stringify({ exit, ...report }));
  return exit;
}

/** Holds the folder's lock from before the first read until old files are gone. */
async function run(asked: ReturnType<typeof options>, report: Report): Promise<number> {
  const capturedAt = new Date().toISOString();
  const path = resolve(asked.out ?? join(HOME_FOLDER, backupName(capturedAt)));
  const refused = (why: string) => {
    console.error(`BACKUP REFUSED, nothing was written: ${why}`);
    return 1;
  };
  let release: () => void;
  try {
    // Before the lock, so that nothing is touched for a destination that is refused.
    const why = unfit(path, asked.project);
    if (why) return refused(why);
    release = lock(dirname(path));
  } catch (thrown) {
    console.error(`BACKUP FAILED, no file was written: ${(thrown as Error).message}`);
    return thrown instanceof AlreadyRunning ? 1 : 2;
  }
  try {
    const why = unfit(path, asked.project);
    if (why) return refused(why);
    const exit = await backUp(asked, path, capturedAt, report);
    return exit === 0 && asked.keep !== undefined ? deleteOld(asked.keep, asked.project) : exit;
  } finally {
    release();
  }
}

async function backUp(asked: ReturnType<typeof options>, path: string, capturedAt: string, report: Report): Promise<number> {
  try {
    const database = await connect(asked.project, asked.emulator);
    const documents = await readDatabase(database);
    const recipes = recipeCount(documents);
    report.recipes = recipes;
    if (!documents.some(document => document.path === 'household/members')) throw new Error('household/members was not there, so this is not the whole library');
    checkDocuments(documents, asked.project);
    const backup = buildBackup(asked.project, capturedAt, documents);
    const { previous, refusal } = shrinkCheck(path, asked.project, recipes, asked['allow-shrink'] ?? false);
    Object.assign(report, { previousRecipes: previous, documents: backup.count, file: path });
    if (refusal) {
      console.error(`BACKUP REFUSED, nothing was written or deleted: ${refusal}`);
      return 4;
    }
    if (!asked.out) chmodSync(HOME_FOLDER, 0o700);
    save(path, backupText(backup), existsSync(path));
    console.log(`Backed up ${recipes} recipes (${backup.count} documents); the last backup had ${previous ?? 'none to compare'}`);
    console.log(`File: ${path}`);
    console.log(`Size: ${statSync(path).size} bytes`);
    return 0;
  } catch (thrown) {
    console.error(`BACKUP FAILED, no file was written: ${(thrown as Error).message}`);
    return 2;
  }
}

function deleteOld(daily: number, project: string): number {
  try {
    console.log(`Old backups deleted: ${prune(homedir(), daily, project).length}`);
    return 0;
  } catch (thrown) {
    console.error(`The backup is written, but old backups were not deleted: ${(thrown as Error).message}`);
    return 3;
  }
}

process.exitCode = await main(process.argv.slice(2));
