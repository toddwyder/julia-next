// Reading and writing a whole Firestore database over its REST API, for backup and restore.
import { FIRESTORE_ORIGIN } from '../lib/firebase-project.ts';
import { admit, HOUSEHOLD } from '../lib/site.ts';
import { indexFor, libraryFor, TEST_EMAIL } from '../lib/test-household.ts';
import { canonical, documentsRoot, entryWrite, isTimestamp, MAX_REQUEST, PROJECT_ID, writeOf, type Fields, type StoredDocument } from './backup-format.ts';
import { accessToken } from './firebase-session.mjs';

export const HOUSEHOLD_PROJECT = HOUSEHOLD;
/**
 * Read, as the query gives every collection, and left out of the file: the recipe index
 * (`recipeIndex`), which restoring writes again; the daily AI read counts (`usage`), which start
 * again each day; the Keep sync's own records and the sign-in waiting for it (`keepSync`,
 * `keepImported`, `keepSignIn`); and the test household's collections (`pnpm smoke`), which are not
 * the household's data.
 */
const NOT_KEPT = new Set(['usage', 'keepSync', 'keepImported', 'keepSignIn', indexFor('recipes'), ...Object.values(libraryFor(TEST_EMAIL))]);
const PAGE = 300;
/** A commit is all or nothing. One place of its 500 is the recipe index's. */
const BATCH_WRITES = 499;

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
export async function connect(project: string, emulator?: string, job = ''): Promise<Database> {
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

type Row = { document?: { name: string; fields?: Fields }; readTime?: string; done?: boolean; error?: unknown };

/**
 * Everything the database holds but what is not kept, as one query over every collection at every
 * depth, ordered by name. It costs a read a document, those not kept among them. A sub-collection's
 * documents come with the rest, under a document that is not there too. Any failed request, answer
 * that is not whole or document that cannot be placed fails the whole read. Firestore answers a
 * query with nothing left by a row that has a `readTime` and no document, and only that ends it; a
 * row saying just `done` may follow.
 */
export async function readDatabase(database: Database, pageSize = PAGE): Promise<StoredDocument[]> {
  const root = documentsRoot(database.project);
  const documents: StoredDocument[] = [];
  let after: string | undefined;
  // A page cut short must not read as the last one.
  for (;;) {
    const rows = await call<Row[]>(database, `${root}:runQuery`, {
      structuredQuery: {
        from: [{ allDescendants: true }],
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: pageSize,
        ...(after && { startAt: { values: [{ referenceValue: after }], before: false } }),
      },
    });
    if (!Array.isArray(rows) || !rows.some(row => row.document || row.readTime) || rows.some(row => row.error || !(row.document || (row.readTime === undefined ? row.done === true : isTimestamp(row.readTime))))) throw new Error(`Firestore's answer for ${database.project} was not whole`);
    const page = rows.flatMap(row => row.document ?? []);
    if (!page.length) return documents;
    for (const { name, fields = {} } of page) {
      const parts = name.startsWith(`${root}/`) ? name.slice(root.length + 1).split('/') : [];
      // A collection, then a document, as often as it goes.
      if (!parts.length || parts.length % 2 || parts.includes('')) throw new Error(`A document of ${database.project} has a path the backup cannot place`);
      if (!NOT_KEPT.has(parts[0])) documents.push({ path: parts.join('/'), fields });
    }
    after = page.at(-1)!.name;
  }
}

/** The id of a recipe itself, not of a document kept under one. */
const recipeId = (path: string) => /^recipes\/([^/]+)$/.exec(path)?.[1];

/**
 * The commits that writing these documents takes, each counted as the request body that is sent.
 * A commit with recipes in it writes their index entries too.
 */
export function commits(project: string, documents: StoredDocument[]): unknown[][] {
  const wrapper = Buffer.byteLength(canonical({ writes: [] }));
  const batches: { writes: unknown[]; ids: string[]; bytes: number }[] = [];
  for (const document of documents) {
    const write = writeOf(project, document);
    const id = recipeId(document.path);
    // The entry's own bytes are counted as if it were sent alone, which leaves room to spare.
    const size = Buffer.byteLength(canonical(write)) + (id ? Buffer.byteLength(canonical(entryWrite(project, indexFor('recipes'), [id]))) : 0);
    const last = batches.at(-1);
    // The 1 is the comma before it.
    if (!last || last.writes.length === BATCH_WRITES || last.bytes + 1 + size > MAX_REQUEST) {
      batches.push({ writes: [write], ids: id ? [id] : [], bytes: wrapper + size });
    } else {
      last.writes.push(write);
      if (id) last.ids.push(id);
      last.bytes += 1 + size;
    }
  }
  return batches.map(({ writes, ids }) => (ids.length ? [...writes, entryWrite(project, indexFor('recipes'), ids)] : writes));
}

/** Writes each document whole, one commit after another. Deletes nothing. */
export async function writeDocuments(database: Database, documents: StoredDocument[]): Promise<number> {
  let written = 0;
  try {
    for (const writes of commits(database.project, documents)) {
      await call(database, `${documentsRoot(database.project)}:commit`, { writes });
      // The index write is not one of the documents.
      written += writes.filter(write => !(write as { updateMask?: unknown }).updateMask).length;
    }
  } catch (thrown) {
    throw new Error(`${(thrown as Error).message}. ${written} of ${documents.length} documents were written; running it again is safe`, { cause: thrown });
  }
  return written;
}
