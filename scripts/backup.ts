// `pnpm backup` writes everything the household stores into one JSON file. It only reads.
//
//   pnpm backup                       ~/.local/state/julia-backups/julia-YYYY-MM-DD.json (UTC)
//   pnpm backup --keep 7              also delete old files there, keeping 7 daily and 4 weekly
//   pnpm backup --out <path>          write somewhere else
//   pnpm backup --emulator host:port --project <id> --out <path>
//
// Exit codes: 0 the file is written. 1 the command was wrong. 2 no file was written, because
// not everything could be read or saved. 3 the file is written but old files were not deleted.
// The daily morning check runs this: any code but 0 needs a builder.
//
// Kept: every recipe and the household member list. The icons-to-make list is worked out from
// the recipes (lib/missing-icons.js). The daily AI read counts (`usage`) are left out.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { backupName, backupText, buildBackup, countByCollection, prune } from './backup-format.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, readDatabase } from './backup-firestore.ts';

const USAGE = 'usage: pnpm backup [--keep 7] [--out <path>] [--emulator host:port --project <id> --out <path>]';

function options(args: string[]) {
  const { values } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: { out: { type: 'string' }, keep: { type: 'string' }, project: { type: 'string' }, emulator: { type: 'string' } },
  });
  const project = projectId(values.project ?? HOUSEHOLD_PROJECT);
  // The default files are the household's own; a practice run must not replace one.
  if ((values.emulator !== undefined || project !== HOUSEHOLD_PROJECT) && !values.out) throw new Error('Give --out: the default folder holds only the household backups');
  if (values.keep !== undefined && !/^[1-9]\d*$/.test(values.keep)) throw new Error('--keep takes the number of daily backups to keep');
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
  const home = join(homedir(), '.local', 'state', 'julia-backups');
  try {
    const database = await connect(asked.project, asked.emulator);
    const capturedAt = new Date().toISOString();
    const documents = await readDatabase(database);
    const backup = buildBackup(asked.project, capturedAt, documents);
    const path = resolve(asked.out ?? join(home, backupName(capturedAt)));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (!asked.out) chmodSync(home, 0o700);
    save(path, backupText(backup));
    const counts = countByCollection(documents);
    console.log(`Backed up ${counts.recipes ?? 0} recipes (${backup.count} documents: ${JSON.stringify(counts)})`);
    console.log(`File: ${path}`);
    console.log(`Size: ${statSync(path).size} bytes`);
  } catch (thrown) {
    console.error(`BACKUP FAILED, no file was written: ${(thrown as Error).message}`);
    return 2;
  }
  if (asked.keep === undefined) return 0;
  try {
    const removed = prune(home, asked.keep);
    console.log(`Old backups deleted: ${removed.length}`);
    return 0;
  } catch (thrown) {
    console.error(`The backup is written, but old backups were not deleted: ${(thrown as Error).message}`);
    return 3;
  }
}

process.exitCode = await main(process.argv.slice(2));
