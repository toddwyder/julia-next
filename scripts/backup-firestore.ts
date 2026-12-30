// Reading and writing a whole Firestore database over its REST API, for backup and restore.
import { FIRESTORE_ORIGIN } from '../lib/firebase-project.ts';
import { admit, HOUSEHOLD, type Job } from '../lib/site.ts';
import { libraryFor, TEST_EMAIL } from '../lib/test-household.ts';
import { canonical, documentsRoot, MAX_REQUEST, PROJECT_ID, writeOf, type Fields, type StoredDocument } from './backup-format.ts';
import { accessToken } from './firebase-session.mjs';

export const HOUSEHOLD_PROJECT = HOUSEHOLD;
/**
 * Never read: the daily counts, which start again each day, the Keep sync's own records, and the test household's collections
 * (`pnpm smoke`), which are not the household's data.
 */
const NOT_KEPT = new Set(['usage', 'keepSync', 'keepImported', 'keepSignIn', ...Object.values(libraryFor(TEST_EMAIL))]);
const PAGE = 300;
/** A commit is all or nothing. */
const BATCH_WRITES = 500;

export type Database = { project: string; origin: string; token: string };

/** A letter first: a project number would name the household project without saying its id. */
export function projectId(value: string | undefined): string {
  if (!value || !PROJECT_ID.test(value)) throw new Error(`Not a Firebase project id: ${value ?? '(none)'}`);
  return value;
}

/** The --emulator value, if it is none or a port on this machine. */
export function localEmulator(value: string | undefined): string | undefined {
  const port = Number(value === undefined ? 1 : /^(?:127\.0\.0\.1|localhost):(\d{1,5})$/.exec(value)?.[1]);
  if (!(port >= 1 && port <= 65535)) throw new Error('--emulator takes a local host:port');
  return value;
}

/**
 * The emulator, or else the real project, signed in with the Firebase CLI session
 * that provisioning uses (scripts/firebase-session.mjs).
 */
export async function connect(project: string, job: Job, emulator?: string): Promise<Database> {
  if (emulator === undefined && project === HOUSEHOLD) admit(job);
  if (emulator === undefined) return { project, origin: FIRESTORE_ORIGIN, token: await accessToken() };
  return { project, origin: `http://${localEmulator(emulator)}`, token: 'owner' };
}

async function call<Answer>(database: Database, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`${database.origin}/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${database.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : canonical(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (!response.ok) {
    // Google's status word only: its message can quote what was sent.
    const status = /"status":\s*"([A-Z_]+)"/.exec(text)?.[1] ?? '';
    throw new Error(`Firestore answered ${response.status} ${status} for ${database.project}`);
  }
  try {
    return JSON.parse(text) as Answer;
  } catch {
    // The parse error would quote the answer, which holds recipes.
    throw new Error(`Firestore's answer for ${database.project} could not be read`);
  }
}

const encoded = (path: string) => path.split('/').map(encodeURIComponent).join('/');

async function collectionIds(database: Database, parent: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const answer: { collectionIds?: string[]; nextPageToken?: string } = await call(database, `${parent}:listCollectionIds`, { pageSize: PAGE, pageToken });
    ids.push(...answer.collectionIds ?? []);
    pageToken = answer.nextPageToken;
  } while (pageToken);
  return ids;
}

type Listed = { name: string; fields?: Fields; createTime?: string };

/** Every document of one collection and of the collections under each, a page at a time. */
async function readCollection(database: Database, parent: string, collection: string, pageSize: number, into: StoredDocument[]) {
  const root = `${documentsRoot(database.project)}/`;
  let pageToken = '';
  do {
    // showMissing also lists a deleted document that still has collections under it.
    const query = new URLSearchParams({ pageSize: String(pageSize), showMissing: 'true', ...(pageToken && { pageToken }) });
    const answer: { documents?: Listed[]; nextPageToken?: string } = await call(database, `${encoded(parent)}/${encodeURIComponent(collection)}?${query}`);
    const listed = answer.documents ?? [];
    for (const document of listed) {
      if (document.createTime) into.push({ path: document.name.slice(root.length), fields: document.fields ?? {} });
    }
    for (let at = 0; at < listed.length; at += 10) {
      await Promise.all(listed.slice(at, at + 10).map(async ({ name }) => {
        for (const under of await collectionIds(database, encoded(name))) {
          await readCollection(database, name, under, pageSize, into);
        }
      }));
    }
    pageToken = answer.nextPageToken ?? '';
  } while (pageToken);
}

/** Everything the database holds but what is not kept. Any failed request fails the whole read. */
export async function readDatabase(database: Database, pageSize = PAGE): Promise<StoredDocument[]> {
  const root = documentsRoot(database.project);
  const documents: StoredDocument[] = [];
  for (const collection of await collectionIds(database, root)) {
    if (!NOT_KEPT.has(collection)) await readCollection(database, root, collection, pageSize, documents);
  }
  return documents;
}

/** The commits that writing these documents takes, each counted as the request body that is sent. */
export function commits(project: string, documents: StoredDocument[]): unknown[][] {
  const wrapper = Buffer.byteLength(canonical({ writes: [] }));
  const batches: unknown[][] = [];
  let bytes = 0;
  for (const document of documents) {
    const write = writeOf(project, document);
    const size = Buffer.byteLength(canonical(write));
    // The 1 is the comma before it.
    if (!batches.length || batches.at(-1)!.length === BATCH_WRITES || bytes + 1 + size > MAX_REQUEST) {
      batches.push([write]);
      bytes = wrapper + size;
    } else {
      batches.at(-1)!.push(write);
      bytes += 1 + size;
    }
  }
  return batches;
}

/** Writes each document whole, one commit after another. Deletes nothing. */
export async function writeDocuments(database: Database, documents: StoredDocument[]): Promise<number> {
  let written = 0;
  try {
    for (const writes of commits(database.project, documents)) {
      await call(database, `${documentsRoot(database.project)}:commit`, { writes });
      written += writes.length;
    }
  } catch (thrown) {
    throw new Error(`${(thrown as Error).message}. ${written} of ${documents.length} documents were written; running it again is safe`, { cause: thrown });
  }
  return written;
}
