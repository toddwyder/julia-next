// The backup file, and the parts of `pnpm backup` and `pnpm restore` that need no network.
//
// A document's fields are kept exactly as Firestore's REST API writes them, each value tagged
// with its type ({"integerValue":"5"}, {"doubleValue":5}, {"timestampValue":"…"}). Nothing is
// turned into a JavaScript value on the way, so a restore writes back the same types.
import { createHash } from 'node:crypto';
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const SCHEMA_VERSION = 1;

export type Value = Record<string, unknown>;
export type Fields = Record<string, Value>;
/** `path` is below the database root, such as `recipes/abc`. */
export type StoredDocument = { path: string; fields: Fields };
export type Backup = {
  schemaVersion: number;
  project: string;
  capturedAt: string;
  count: number;
  documents: StoredDocument[];
  sha256: string;
};

/** JSON with every object's keys in order, so that the same data is always the same text. */
export function canonical(value: unknown, indent = '', step = ''): string {
  // JSON.stringify would write -0 as 0, and Firestore keeps the two apart.
  if (Object.is(value, -0)) return '-0';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const list = Array.isArray(value);
  const inner = indent + step;
  const object = value as Record<string, unknown>;
  const items = list
    ? (value as unknown[]).map(item => canonical(item, inner, step))
    : Object.keys(object).filter(key => object[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${step ? ' ' : ''}${canonical(object[key], inner, step)}`);
  const [open, close] = list ? ['[', ']'] : ['{', '}'];
  if (!step || !items.length) return `${open}${items.join(',')}${close}`;
  return `${open}\n${inner}${items.join(`,\n${inner}`)}\n${indent}${close}`;
}

const digest = (content: Omit<Backup, 'sha256'>) => createHash('sha256').update(canonical(content)).digest('hex');

export function buildBackup(project: string, capturedAt: string, documents: StoredDocument[]): Backup {
  const sorted = documents.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const content = { schemaVersion: SCHEMA_VERSION, project, capturedAt, count: sorted.length, documents: sorted };
  return { ...content, sha256: digest(content) };
}

export const backupText = (backup: Backup) => `${canonical(backup, '', '  ')}\n`;

/** Refuses a file that is not a backup of this schema, or that changed since it was written. */
export function parseBackup(text: string): Backup {
  const { sha256, ...content } = JSON.parse(text) as Backup;
  if (content.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`This backup has schema version ${content.schemaVersion}; this restore reads version ${SCHEMA_VERSION}`);
  }
  if (digest(content) !== sha256) throw new Error('The SHA-256 does not match: the file is damaged or was edited');
  if (content.documents.length !== content.count) throw new Error('The document count does not match the file');
  return { ...content, sha256 };
}

export const documentsRoot = (project: string) => `projects/${project}/databases/(default)/documents`;

/** A reference into the backed-up project points at the same document in the restored one. */
export function retarget(fields: Fields, from: string, to: string): Fields {
  const before = `${documentsRoot(from)}/`;
  const value = (stored: Value): Value => {
    if (typeof stored.referenceValue === 'string' && stored.referenceValue.startsWith(before)) {
      return { referenceValue: `${documentsRoot(to)}/${stored.referenceValue.slice(before.length)}` };
    }
    if (stored.arrayValue) {
      const { values } = stored.arrayValue as { values?: Value[] };
      return values ? { arrayValue: { values: values.map(value) } } : stored;
    }
    if (stored.mapValue) {
      const { fields: inner } = stored.mapValue as { fields?: Fields };
      return inner ? { mapValue: { fields: map(inner) } } : stored;
    }
    return stored;
  };
  const map = (from: Fields): Fields => Object.fromEntries(Object.entries(from).map(([key, stored]) => [key, value(stored)]));
  return map(fields);
}

/** How many documents each top-level collection has. */
export function countByCollection(documents: StoredDocument[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { path } of documents) {
    const collection = path.split('/')[0];
    counts[collection] = (counts[collection] ?? 0) + 1;
  }
  return counts;
}

const DAILY_NAME = /^julia-(\d{4}-\d{2}-\d{2})\.json$/;
export const backupName = (capturedAt: string) => `julia-${capturedAt.slice(0, 10)}.json`;

/** The Monday that starts a date's week. */
function week(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/**
 * The backups to delete: not one of the newest `daily`, and not the newest of one of the
 * four most recent weeks before those. A file that is not a daily backup is never listed.
 */
export function expired(names: string[], daily: number, weekly = 4): string[] {
  const older = names.filter(name => DAILY_NAME.test(name)).toSorted().reverse().slice(daily);
  const kept = new Map<string, string>();
  for (const name of older) {
    const start = week(DAILY_NAME.exec(name)![1]);
    if (!kept.has(start) && kept.size < weekly) kept.set(start, name);
  }
  const keep = new Set(kept.values());
  return older.filter(name => !keep.has(name));
}

export function prune(directory: string, daily: number): string[] {
  const names = expired(readdirSync(directory), daily);
  for (const name of names) unlinkSync(join(directory, name));
  return names;
}
