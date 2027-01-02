// `pnpm -s restore` puts a backup file back, plain or packed with gzip as its copy on GitHub is. Always
// run it with `-s`.
//
//   pnpm -s restore <file> --project <id>                         into a project you name
//   pnpm -s restore <file> --project <id> --emulator host:port    into a local Firestore emulator
//   pnpm -s restore <file> --project julia-home-261225 --really-household
//   pnpm -s restore <file> --test-site    into the test site's project, never the household's
//
// The whole file is checked before anything is written: its SHA-256, its schema version, and every
// document's path and values against Firestore's limits. Up to 499 documents (and 9 MB) are then
// written in one commit, all or nothing. A larger file takes several, so a refusal by Firestore
// part way would leave some written: add --i-know-it-may-be-partial. Each document
// in the file is written whole, so a recipe changed since the backup goes back to how it was
// then. A document that is not in the file is left alone: nothing is deleted.
//
// Exit codes: 0 restored. 1 refused or misused, and nothing written. 2 the restore failed; the
// message says how far it got.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

import { checkDocuments, countByCollection, parseBackup, retarget } from './backup-format.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { testSite as testSiteReads } from './test-session.ts';
import { commits, connect, HOUSEHOLD_PROJECT, localEmulator, projectId, writeDocuments } from './backup-firestore.ts';

const USAGE = 'usage: pnpm -s restore <file> --project <id> [--emulator host:port] [--really-household] [--test-site] [--i-know-it-may-be-partial]';

function prepare(args: string[]) {
  const { values, positionals } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: { project: { type: 'string' }, emulator: { type: 'string' }, 'really-household': { type: 'boolean' }, 'test-site': { type: 'boolean' }, 'i-know-it-may-be-partial': { type: 'boolean' } },
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error('Name one backup file');
  const testSite = values['test-site'];
  const project = projectId(values.project ?? (testSite ? TEST_SITE_FIREBASE_CONFIG.projectId : undefined));
  if (testSite && (project !== TEST_SITE_FIREBASE_CONFIG.projectId || values['really-household'])) {
    throw new Error(`--test-site writes only into ${TEST_SITE_FIREBASE_CONFIG.projectId}: a write to ${HOUSEHOLD_PROJECT} or any other project is refused`);
  }
  if (project === HOUSEHOLD_PROJECT && !values['really-household']) {
    throw new Error(`${project} is the household's own library. To write into it, add --really-household`);
  }
  const emulator = localEmulator(values.emulator);
  const [file] = positionals;
  const read = readFileSync(file);
  try {
    // A gzip file's first two bytes.
    const text = (read.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b])) ? gunzipSync(read) : read).toString('utf8');
    const backup = parseBackup(text);
    const documents = backup.documents.map(({ path, fields }) => ({ path, fields }));
    checkDocuments(documents, backup.project);
    for (const document of documents) document.fields = retarget(document.fields, backup.project, project);
    checkDocuments(documents, project);
    const parts = commits(project, documents).length;
    if (parts > 1 && !values['i-know-it-may-be-partial']) {
      throw new Error(`it takes ${parts} commits, so it could stop part way. To restore it anyway, add --i-know-it-may-be-partial`);
    }
    return { project, emulator, backup, documents };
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
  const { project, emulator, backup, documents } = ready;
  try {
    // A restore only writes, but nothing of ours starts on the test site once its day's reads are used.
    if (project === TEST_SITE_FIREBASE_CONFIG.projectId && !emulator) await testSiteReads.start(1);
    const database = await connect(project, emulator, 'restore');
    const written = await writeDocuments(database, documents);
    console.log(`Restored ${written} of ${backup.count} documents into ${project}: ${JSON.stringify(countByCollection(documents))}`);
    console.log(`From backup ${backup.sha256.slice(0, 8)}, taken ${backup.capturedAt}`);
    return 0;
  } catch (thrown) {
    console.error(`RESTORE FAILED: ${(thrown as Error).message}`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
