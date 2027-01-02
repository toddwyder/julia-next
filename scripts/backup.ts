// `pnpm -s backup` writes everything the household stores into one JSON file. It only reads. Always run it with `-s`,
// so that pnpm adds no lines of its own after the status record.
//
//   pnpm -s backup                    ~/.local/state/julia-backups/julia-YYYY-MM-DD.json (UTC)
//   pnpm -s backup --keep 7           also delete old files there, keeping 7 daily and 4 weekly
//   pnpm -s backup --allow-shrink     save although many recipes are gone since the last backup
//   pnpm -s backup --out <path>       write a new file somewhere else, outside this repository
//   pnpm -s backup --emulator host:port --project <id> --out <path>     a practice project only
//
// No file is ever replaced. A second run of a day writes julia-YYYY-MM-DD-2.json, then -3, so take
// the file's name from the last line of output.
//
// Exit codes. The daily morning check runs this and alerts on every code but 0.
//   0  the file is written
//   1  refused: the command was wrong or asked for something not allowed, --out is there already,
//      others can write to the folder, or a backup is already running. Nothing is written
//   2  not everything could be read, or the file could not be saved. Nothing is written
//   3  the file is written, but old files were not deleted
//   4  refused because the backup shrank. Nothing is written or deleted
// The last line of output is always JSON: exit and recipes (null when unknown), and when the
// library was read, previousRecipes, gone, documents and file. `gone` counts the recipes of the last
// backup that the library no longer has, whatever was added since; null with no backup to compare.
// It is information and changes no exit code. The `julia-next.backup` event carries it too.
//
// The read goes page by page and is not one moment in time: a recipe changed during it may be
// saved as it was before or after.
//
// Refused as shrunk, unless --allow-shrink: a library with no recipes, or with over a fifth fewer
// than the newest backup in the folder being written to, whatever that file is called.
//
// Kept: every recipe, the shopping list, the pantry staples, the corrected
// aisles, the aisle order and the household member list. Only recipes count toward
// shrinking: a shopping list empties every week. The icons-to-make list is worked out from
// the recipes (lib/missing-icons.js). Read and left out of the file: the recipe index
// (`recipeIndex`), the daily AI read counts (`usage`), the Keep sync's records and the sign-in
// waiting for it (`keepSync`, `keepImported`, `keepSignIn`), and the test household's collections
// (lib/test-household.ts), which are not the household's data.
//
// --keep deletes only files recorded in that folder as written there (.julia-written.json), still
// holding what was written. A backup copied in from elsewhere stays.
import { chmodSync, existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { BACKUP_FOLDER, backupEvent, backupText, buildBackup, checkDocuments, freeNames, insideCheckout, openFolder, prune, publish, record, recipeCount, removeDrafts, shrinkCheck, type Folder } from './backup-format.ts';
import { connect, HOUSEHOLD_PROJECT, localEmulator, projectId, readDatabase } from './backup-firestore.ts';
import { AlreadyRunning, lock } from './backup-lock.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { keptKey } from './observe-read.ts';
import { enterHousehold } from './doorway.ts';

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
  localEmulator(values.emulator);
  // The default files are the household's own; a practice run must not replace one.
  if ((values.emulator !== undefined || project !== HOUSEHOLD_PROJECT) && !values.out) throw new Error('Give --out: the default folder holds only the household backups');
  if (values.emulator !== undefined && project === HOUSEHOLD_PROJECT) throw new Error('--emulator needs --project with a practice project: its file must not pass for a household backup');
  if (project !== HOUSEHOLD_PROJECT && values.out && place(dirname(resolve(values.out))) === place(HOME_FOLDER)) throw new Error('The default folder holds only the household backups');
  if (values.keep !== undefined && !/^[1-9]\d*$/.test(values.keep)) throw new Error('--keep takes the number of daily backups to keep');
  if (values.keep !== undefined && values.out !== undefined) throw new Error('--keep deletes only from the default folder, so it cannot go with --out');
  if (values.out !== undefined && basename(resolve(values.out)).startsWith('.julia-')) throw new Error('Names starting .julia- are the backup\'s own');
  if (insideCheckout(values.out ?? join(HOME_FOLDER, 'any'), CHECKOUT)) throw new Error('A backup is never written inside this repository');
  return { ...values, project, keep: values.keep === undefined ? undefined : Number(values.keep) };
}

/** Why nothing may be written, if nothing may. Looked at before the lock and again under it. */
function unfit(directory: string, out: string | undefined): string | undefined {
  const folder = statSync(directory, { throwIfNoEntry: false });
  if (folder && folder.mode & 0o022) return `Others can write to ${directory}. Run chmod 700 on it`;
  if (out && lstatSync(out, { throwIfNoEntry: false })) return `${out} is there already, and nothing is ever replaced`;
  return undefined;
}

type Report = { recipes: number | null; previousRecipes?: number | null; gone?: number | null; documents?: number; file?: string };

/** Tells `pnpm triage` how a household backup ended. Never throws, and prints nothing. */
async function tell(exit: number, gone: Report['gone']) {
  if (process.env.JULIA_BACKUP_TEST === '1') return;
  try {
    const env = { AXIOM_TOKEN: await keptKey('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
    await backupEvent(exit, gone, { env });
  } catch {
    // unreported: there is no key to report with, and the morning check still reads the exit code
  }
}

async function main(args: string[]): Promise<number> {
  const report: Report = { recipes: null };
  let asked: ReturnType<typeof options> | undefined;
  let exit: number;
  try {
    asked = options(args);
  } catch (thrown) {
    console.error(`${(thrown as Error).message}\n${USAGE}`);
  }
  try {
    exit = asked ? await run(asked, report) : 1;
  } catch (thrown) {
    console.error(`BACKUP FAILED, no file was written: ${(thrown as Error).message}`);
    exit = 2;
  }
  // A practice run or a copy put elsewhere is not the household's daily backup.
  if (asked && !asked.emulator && !asked.out && asked.project === HOUSEHOLD_PROJECT) await tell(exit, report.gone);
  console.log(JSON.stringify({ exit, ...report }));
  return exit;
}

/** Holds the folder and its lock from before the first read until old files are gone. */
async function run(asked: ReturnType<typeof options>, report: Report): Promise<number> {
  const out = asked.out === undefined ? undefined : resolve(asked.out);
  const directory = out ? dirname(out) : HOME_FOLDER;
  // Before the lock, so that nothing is touched for a destination that is refused.
  const early = unfit(directory, out);
  if (early) return refused(early);
  let release: () => void;
  try {
    release = await lock(directory);
  } catch (thrown) {
    if (!(thrown instanceof AlreadyRunning)) throw thrown;
    console.error(`BACKUP REFUSED, nothing was written: ${thrown.message}`);
    return 1;
  }
  let folder: Folder | undefined;
  try {
    folder = openFolder(directory);
    const why = unfit(directory, out);
    if (why) return refused(why);
    removeDrafts(folder.at);
    const { exit, unrecorded } = await backUp(asked, folder, out, report);
    if (exit !== 0) return exit;
    if (unrecorded) {
      console.error(`The backup is written, but not recorded, so it will never be deleted: ${unrecorded}`);
      return 3;
    }
    return asked.keep === undefined ? 0 : deleteOld(asked.keep, asked.project, folder);
  } finally {
    folder?.close();
    release();
  }
}

function refused(why: string): number {
  console.error(`BACKUP REFUSED, nothing was written: ${why}`);
  return 1;
}

async function backUp(asked: ReturnType<typeof options>, folder: Folder, out: string | undefined, report: Report): Promise<{ exit: number; unrecorded?: string }> {
  const capturedAt = new Date().toISOString();
  const local = asked.emulator !== undefined || asked.project !== HOUSEHOLD_PROJECT;
  const endWatch = local ? () => {} : await enterHousehold('backup', { say: line => console.error(line) });
  const database = await connect(asked.project, asked.emulator, 'backup');
  const documents = await readDatabase(database).finally(endWatch);
  const recipes = recipeCount(documents);
  report.recipes = recipes;
  if (!documents.some(document => document.path === 'household/members')) throw new Error('household/members was not there, so this is not the whole library');
  checkDocuments(documents, asked.project);
  const names = () => (out ? [basename(out)] : freeNames(folder.at, capturedAt.slice(0, 10)));
  const { previous, gone, refusal } = shrinkCheck(folder.at, asked.project, documents, asked['allow-shrink'] ?? false);
  Object.assign(report, { previousRecipes: previous, gone, documents: documents.length, file: out ?? join(folder.path, [...names()][0]) });
  if (refusal) {
    console.error(`BACKUP REFUSED, nothing was written or deleted: ${refusal}`);
    return { exit: 4 };
  }
  // The read takes a while: look again at where this is about to be written.
  if (folder.replaced()) throw new Error(`${folder.path} was replaced while the library was being read`);
  if (insideCheckout(join(folder.at, 'any'), CHECKOUT)) return { exit: refused('A backup is never written inside this repository') };
  if (!out) chmodSync(folder.at, 0o700);
  const backup = buildBackup(asked.project, capturedAt, documents);
  const held = publish(folder.at, names(), () => backupText(backup));
  if (!held) return { exit: refused(`${out ?? folder.path} is there already, and nothing is ever replaced`) };
  const path = join(folder.path, basename(held));
  report.file = path;
  console.log(`Backed up ${recipes} recipes (${documents.length} documents); the last backup had ${previous === null ? 'none to compare' : `${previous}, ${gone} of them gone now`}`);
  console.log(`File: ${path}`);
  console.log(`Size: ${statSync(held).size} bytes`);
  // Only what is in the default folder is ever pruned, so only that is recorded.
  if (out) return { exit: 0 };
  try {
    record(folder.at, basename(held), backup.sha256);
    return { exit: 0 };
  } catch (thrown) {
    return { exit: 0, unrecorded: (thrown as Error).message };
  }
}

function deleteOld(daily: number, project: string, folder: Folder): number {
  try {
    const deleted = prune(homedir(), daily, project, folder).length;
    const kept = readdirSync(folder.at).filter(name => name.endsWith('.json') && !name.startsWith('.')).length;
    console.log(`Old backups deleted: ${deleted}; kept: ${kept}`);
    return 0;
  } catch (thrown) {
    console.error(`The backup is written, but old backups were not deleted: ${(thrown as Error).message}`);
    return 3;
  }
}

process.exitCode = await main(process.argv.slice(2));
