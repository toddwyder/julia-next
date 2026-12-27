// `pnpm restore` puts a backup file back.
//
//   pnpm restore <file> --project <id>                         into a project you name
//   pnpm restore <file> --project <id> --emulator host:port    into a local Firestore emulator
//   pnpm restore <file> --project julia-home-261225 --really-household
//
// The whole file is checked before anything is written: its SHA-256, its schema version, and every
// document's path and values. Each document
// in the file is written whole, so a recipe changed since the backup goes back to how it was
// then. A document that is not in the file is left alone: nothing is deleted.
//
// Exit codes: 0 restored. 1 refused or misused, and nothing written. 2 the restore failed; the
// message says how far it got.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { checkDocuments, countByCollection, parseBackup, retarget } from './backup-format.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, writeDocuments } from './backup-firestore.ts';

const USAGE = 'usage: pnpm restore <file> --project <id> [--emulator host:port] [--really-household]';

function prepare(args: string[]) {
  const { values, positionals } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: { project: { type: 'string' }, emulator: { type: 'string' }, 'really-household': { type: 'boolean' } },
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error('Name one backup file');
  const project = projectId(values.project);
  if (project === HOUSEHOLD_PROJECT && !values['really-household']) {
    throw new Error(`${project} is the household's own library. To write into it, add --really-household`);
  }
  const [file] = positionals;
  const text = readFileSync(file, 'utf8');
  try {
    const backup = parseBackup(text);
    checkDocuments(backup.documents);
    return { project, emulator: values.emulator, backup };
  } catch (thrown) {
    throw new Error(`${file}: ${(thrown as Error).message}`, { cause: thrown });
  }
}

async function main(args: string[]): Promise<number> {
  let ready: ReturnType<typeof prepare>;
  try {
    ready = prepare(args);
  } catch (thrown) {
    console.error(`Nothing was restored: ${(thrown as Error).message}\n${USAGE}`);
    return 1;
  }
  const { project, emulator, backup } = ready;
  try {
    const database = await connect(project, emulator);
    const documents = backup.documents.map(({ path, fields }) => ({ path, fields: retarget(fields, backup.project, project) }));
    const written = await writeDocuments(database, documents);
    console.log(`Restored ${written} of ${backup.count} documents into ${project}: ${JSON.stringify(countByCollection(documents))}`);
    console.log(`From the backup of ${backup.project} taken ${backup.capturedAt}`);
    return 0;
  } catch (thrown) {
    console.error(`RESTORE FAILED: ${(thrown as Error).message}`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
