// What the Keep sync reads and writes in the household's database, over the REST API with the
// machine's Firebase CLI session, as backup and restore do (scripts/backup-firestore.ts).
import { createHash } from 'node:crypto';

import { SIGN_IN, type SignInRequest } from '../lib/keep-sign-in.ts';
import { itemFor, type KeepItem, type KeepStatus } from '../lib/shopping/keep.ts';
import { documentsRoot, type Fields } from './backup-format.ts';
import type { Database } from './backup-firestore.ts';
import { firestoreFields } from './smoke-seed.ts';

/** One record for each Keep line Julia has had, so that none is ever added twice. */
export const IMPORTED = 'keepImported';
export const STATUS = 'keepSync/status';

async function call(database: Database, path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown) {
  const response = await fetch(`${database.origin}/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${database.token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const answer = await response.json().catch(() => ({})) as any;
  return { status: response.status, answer };
}

const value = (field: Record<string, unknown> | undefined) => field && Object.values(field)[0];
const plain = (fields: Fields = {}) => Object.fromEntries(Object.entries(fields).map(([key, held]) => [key, value(held as Record<string, unknown>)]));

async function shoppingList(database: Database) {
  const items: { name: string; done: boolean; recipeId?: string; removed?: boolean }[] = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({ pageSize: '300', ...(pageToken && { pageToken }) });
    const { status, answer } = await call(database, `${documentsRoot(database.project)}/shopping?${query}`, 'GET');
    if (status !== 200) throw new Error(`Firestore answered ${status}`);
    for (const document of answer.documents ?? []) items.push(plain(document.fields) as typeof items[number]);
    pageToken = answer.nextPageToken ?? '';
  } while (pageToken);
  // What was removed from a line's menu is not on the list.
  return items.filter(item => !item.removed);
}

/**
 * Puts the Keep lines on the household's list. The answer holds only the lines Julia now has, and
 * those are the only ones that may be cleared from Keep; a failed write throws instead.
 * A line is added and recorded as had in one commit, which the database refuses if it was had before.
 */
export async function saveToJulia(database: Database, lines: readonly KeepItem[]): Promise<{ had: KeepItem[]; added: number }> {
  const had: KeepItem[] = [];
  let added = 0;
  if (!lines.length) return { had, added };
  const root = documentsRoot(database.project);
  const list = await shoppingList(database);
  for (const line of lines) {
    // The text is part of the name of the line, so one reworded after a failed clear is a new one.
    const key = createHash('sha256').update(`${line.id}\n${line.text}`).digest('hex').slice(0, 40);
    const item = itemFor(`keep-${key}`, line.text, list);
    const write = (path: string, data: Record<string, unknown>) => ({ update: { name: `${root}/${path}`, fields: firestoreFields(data) } });
    const { status, answer } = await call(database, `${root}:commit`, 'POST', {
      writes: [
        { ...write(`${IMPORTED}/${key}`, { importedAt: new Date().toISOString() }), currentDocument: { exists: false } },
        ...(item ? [write(`shopping/${item.id}`, item)] : []),
      ],
    });
    if (status === 200) {
      if (item) {
        list.push(item);
        added += 1;
      }
    } else if (answer.error?.status !== 'ALREADY_EXISTS') {
      throw new Error(`Firestore answered ${status}`);
    }
    had.push(line);
  }
  return { had, added };
}

export async function writeStatus(database: Database, status: KeepStatus) {
  const answer = await call(database, `${documentsRoot(database.project)}/${STATUS}`, 'PATCH', { fields: firestoreFields(status) });
  if (answer.status !== 200) throw new Error(`Firestore answered ${answer.status}`);
}

export async function readStatus(database: Database): Promise<KeepStatus | undefined> {
  const { status, answer } = await call(database, `${documentsRoot(database.project)}/${STATUS}`, 'GET');
  if (status === 404) return undefined;
  if (status !== 200) throw new Error(`Firestore answered ${status}`);
  return plain(answer.fields) as KeepStatus;
}

/** The sign-in the Voice adding page left, if any, with the version of it that was read. */
export async function readSignIn(database: Database): Promise<SignInRequest & { version: string } | undefined> {
  const { status, answer } = await call(database, `${documentsRoot(database.project)}/${SIGN_IN}`, 'GET');
  if (status === 404) return undefined;
  if (status !== 200) throw new Error(`Firestore answered ${status}`);
  return { ...plain(answer.fields) as SignInRequest, version: answer.updateTime };
}

/** Removes it, unless a newer one has taken its place. */
export async function removeSignIn(database: Database, version: string) {
  const root = documentsRoot(database.project);
  const { status, answer } = await call(database, `${root}:commit`, 'POST', {
    writes: [{ delete: `${root}/${SIGN_IN}`, currentDocument: { updateTime: version } }],
  });
  if (status !== 200 && answer.error?.status !== 'FAILED_PRECONDITION') throw new Error(`Firestore answered ${status}`);
}
