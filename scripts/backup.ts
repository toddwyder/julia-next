// `pnpm backup` writes everything the household stores into one JSON file. It only reads.
//
//   pnpm -s backup                    ~/.local/state/julia-backups/julia-YYYY-MM-DD.json (UTC)
//   pnpm -s backup --keep 7           also delete old files there, keeping 7 daily and 4 weekly
//   pnpm backup --allow-shrink        save although many recipes are gone since the last backup
//   pnpm backup --out <path>          write somewhere else, outside this repository
//   pnpm backup --emulator host:port --project <id> --out <path>
//
// Exit codes. The daily morning check runs this and alerts on every code but 0.
//   0  the file is written
//   1  refused: the command was wrong or asked for something not allowed. Nothing is written
//   2  not everything could be read, or the file could not be saved. Nothing is written
//   3  the file is written, but old files were not deleted
//   4  refused because the backup shrank. Nothing is written or deleted
// Unless the code is 1, the last line of output is JSON: exit, recipes, previousRecipes,
// documents, file. `-s` keeps pnpm from adding its own lines after it.
//
// Refused as shrunk: a file that would replace one with more recipes (always), and a library with
// no recipes or over a fifth fewer than the last backup (unless --allow-shrink).
//
// Kept: every recipe and the household member list. The icons-to-make list is worked out from
// the recipes (lib/missing-icons.js). The daily AI read counts (`usage`) are left out.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { backupName, backupText, buildBackup, checkDocuments, insideCheckout, prune, recipeCount, shrinkCheck } from './backup-format.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, readDatabase } from './backup-firestore.ts';

const USAGE = 'usage: pnpm backup [--keep 7] [--allow-shrink] [--out <path>] [--emulator host:port --project <id> --out <path>]';
const CHECKOUT = join(import.meta.dirname, '..');
const HOME_FOLDER = join(homedir(), '.local', 'state', 'julia-backups');

function options(args: string[]) {
  const { values } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: { out: { type: 'string' }, keep: { type: 'string' }, project: { type: 'string' }, emulator: { type: 'string' }, 'allow-shrink': { type: 'boolean' } },
  });
  const project = projectId(values.project ?? HOUSEHOLD_PROJECT);
  // The default files are the household's own; a practice run must not replace one.
  if ((values.emulator !== undefined || project !== HOUSEHOLD_PROJECT) && !values.out) throw new Error('Give --out: the default folder holds only the household backups');
  if (values.keep !== undefined && !/^[1-9]\d*$/.test(values.keep)) throw new Error('--keep takes the number of daily backups to keep');
  if (values.keep !== undefined && values.out !== undefined) throw new Error('--keep deletes only from the default folder, so it cannot go with --out');
  if (insideCheckout(values.out ?? join(HOME_FOLDER, 'any'), CHECKOUT)) throw new Error('A backup is never written inside this repository');
  return { ...values, project, keep: values.keep === undefined ? undefined : Number(values.keep) };
}

/** Whole or not at all, readable by this user alone. */
function save(path: string, text: string) {
  const draft = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(draft, text, { mode: 0o600, flag: 'wx' });
    chmodSync(draft, 0o600);
    renameSync(draft, path);
  } finally {
    rmSync(draft, { force: true });
  }
}

async function main(args: string[]): Promise<number> {
  let asked: ReturnType<typeof options>;
  try {
    asked = options(args);
  } catch (thrown) {
    console.error(`${(thrown as Error).message}\n${USAGE}`);
    return 1;
  }
  const report: { recipes?: number; previousRecipes?: number | null; documents?: number; file?: string } = {};
  const exit = await backUp(asked, report);
  console.log(JSON.stringify({ exit, ...report }));
  return exit;
}

async function backUp(asked: ReturnType<typeof options>, report: Record<string, unknown>): Promise<number> {
  try {
    const database = await connect(asked.project, asked.emulator);
    const capturedAt = new Date().toISOString();
    const documents = await readDatabase(database);
    if (!documents.some(({ path }) => path === 'household/members')) throw new Error('household/members was not there, so this is not the whole library');
    checkDocuments(documents);
    const backup = buildBackup(asked.project, capturedAt, documents);
    const path = resolve(asked.out ?? join(HOME_FOLDER, backupName(capturedAt)));
    const recipes = recipeCount(documents);
    const { previous, refusal } = shrinkCheck(path, asked.project, recipes, asked['allow-shrink'] ?? false);
    Object.assign(report, { recipes, previousRecipes: previous, documents: backup.count, file: path });
    if (refusal) {
      console.error(`BACKUP REFUSED, nothing was written or deleted: ${refusal}`);
      return 4;
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (!asked.out) chmodSync(HOME_FOLDER, 0o700);
    save(path, backupText(backup));
    console.log(`Backed up ${recipes} recipes (${backup.count} documents); the last backup had ${previous ?? 'none to compare'}`);
    console.log(`File: ${path}`);
    console.log(`Size: ${statSync(path).size} bytes`);
  } catch (thrown) {
    console.error(`BACKUP FAILED, no file was written: ${(thrown as Error).message}`);
    return 2;
  }
  if (asked.keep === undefined) return 0;
  try {
    const removed = prune(HOME_FOLDER, asked.keep);
    console.log(`Old backups deleted: ${removed.length}`);
    return 0;
  } catch (thrown) {
    console.error(`The backup is written, but old backups were not deleted: ${(thrown as Error).message}`);
    return 3;
  }
}

process.exitCode = await main(process.argv.slice(2));
