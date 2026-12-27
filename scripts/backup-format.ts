// The backup file, and the parts of `pnpm -s backup` and `pnpm -s restore` that need no network:
// what the file holds, what may be restored from it, and which files may be replaced or deleted.
//
// A document's fields are kept exactly as Firestore's REST API writes them, each value tagged
// with its type ({"integerValue":"5"}, {"doubleValue":5}, {"timestampValue":"…"}). Nothing is
// turned into a JavaScript value on the way, so a restore writes back the same types.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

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

const JSON_TOKEN =
  // oxlint-disable-next-line no-control-regex -- JSON forbids these inside a string.
  /[ \t\n\r]+|[{}[\]:,]|"[^"\\\u0000-\u001f]*(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})[^"\\\u0000-\u001f]*)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/**
 * The byte where a text stops being JSON. The runtime's own parse error quotes the text, which
 * here is the household's recipes, so it is never printed.
 */
function brokenAt(text: string): number {
  const open: string[] = [];
  let expect: 'value' | 'first' | 'key' | 'colon' | 'next' = 'value';
  let at = 0;
  for (; at < text.length; at = JSON_TOKEN.lastIndex) {
    JSON_TOKEN.lastIndex = at;
    const token = JSON_TOKEN.exec(text)?.[0];
    if (token === undefined) break;
    if (!token.trim()) continue;
    const inside = open.at(-1);
    const closes = token === (inside === '{' ? '}' : ']') && (expect === 'first' || expect === 'next');
    if (closes) {
      open.pop();
      expect = 'next';
    } else if (expect === 'next' && inside && token === ',') expect = inside === '{' ? 'key' : 'value';
    else if (expect === 'colon' && token === ':') expect = 'value';
    else if ((expect === 'key' || (expect === 'first' && inside === '{')) && token.startsWith('"')) expect = 'colon';
    else if ((expect === 'value' || (expect === 'first' && inside === '[')) && !'}]:,'.includes(token)) {
      if (token === '{' || token === '[') {
        open.push(token);
        expect = 'first';
      } else expect = 'next';
    } else break;
  }
  return Buffer.byteLength(text.slice(0, at));
}

/** Refuses a file that is not a backup of this schema, or that changed since it was written. */
export function parseBackup(text: string): Backup {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    throw new Error(`The file is not valid JSON at byte ${brokenAt(text)}`);
  }
  const { sha256, ...content } = (read ?? {}) as Backup;
  if (content.schemaVersion !== SCHEMA_VERSION) {
    const found = typeof content.schemaVersion === 'number' ? content.schemaVersion : 'none';
    throw new Error(`This backup has schema version ${found}; this restore reads version ${SCHEMA_VERSION}`);
  }
  if (digest(content) !== sha256) throw new Error('The SHA-256 does not match: the file is damaged or was edited');
  if (!Array.isArray(content.documents) || content.documents.length !== content.count) throw new Error('The document count does not match the file');
  return { ...content, sha256 };
}

/** The top-level collections a backup may hold. A new one is added here, or backups fail. */
const COLLECTIONS = new Set(['household', 'recipes']);

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const within = (value: unknown, limit: number) => typeof value === 'number' && Math.abs(value) <= limit;
const bytes = (text: string) => Buffer.byteLength(text);
const reserved = (name: string) => /^__.*__$/.test(name);

// Firestore's limits, as firebase.google.com/docs/firestore/quotas gives them.
const MAX_DOCUMENT = 1_048_576;
const MAX_VALUE = MAX_DOCUMENT - 89;
const MAX_NAME = 1500;
const MAX_DOCUMENT_NAME = 6144;
const MAX_DEPTH = 20;
const MAX_SUBCOLLECTIONS = 100;

/** A document's name as Firestore counts it (firebase.google.com/docs/firestore/storage-size). */
const nameSize = (path: string) => path.split('/').reduce((size, part) => size + bytes(part) + 1, 16);

function isDocumentPath(path: string): boolean {
  const parts = path.split('/');
  return parts.length % 2 === 0 && parts.length / 2 <= MAX_SUBCOLLECTIONS + 1 && path.isWellFormed()
    && parts.every(part => part !== '' && part !== '.' && part !== '..' && !reserved(part) && bytes(part) <= MAX_NAME);
}

/** RFC 3339, within the years Firestore holds once any offset is applied. */
function isTimestamp(value: unknown): boolean {
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.\d{1,9})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts) return false;
  const [, date, time, offset] = parts;
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(date)) return false;
  const instant = Date.parse(`${date}${time}${offset}`);
  return instant >= Date.parse('0001-01-01T00:00:00Z') && instant <= Date.parse('9999-12-31T23:59:59Z');
}

/** The bytes a value takes in Firestore, or undefined when Firestore would not take it. */
type Size = (value: unknown, depth: number, pathBytes: number, project: string) => number | undefined;
const sized = (valid: boolean, size: number) => (valid ? size : undefined);

const isVector = ({ __type__, value, ...more }: Record<string, unknown>) => {
  const values = (value as { arrayValue?: { values?: unknown } } | undefined)?.arrayValue?.values;
  return (__type__ as Value | undefined)?.stringValue === '__vector__' && !Object.keys(more).length
    && Array.isArray(values) && values.length > 0 && values.length <= 2048
    && values.every(item => isMap(item) && 'doubleValue' in item && valueSize(item, 1, 0, '') !== undefined);
};

/** One entry for each type Firestore stores. */
const TYPES: Record<string, Size> = {
  nullValue: value => sized(value === null, 1),
  booleanValue: value => sized(typeof value === 'boolean', 1),
  integerValue: value => sized(typeof value === 'string' && /^(0|-?[1-9]\d{0,18})$/.test(value) && BigInt.asIntN(64, BigInt(value)) === BigInt(value), 8),
  doubleValue: value => sized(Number.isFinite(value) || value === 'NaN' || value === 'Infinity' || value === '-Infinity', 8),
  timestampValue: value => sized(isTimestamp(value), 8),
  stringValue: value => (typeof value === 'string' && value.isWellFormed() ? bytes(value) + 1 : undefined),
  // Standard Base64 and only its one spelling: decoding and encoding again gives the same text.
  bytesValue: value => {
    const decoded = typeof value === 'string' ? Buffer.from(value, 'base64') : undefined;
    return decoded && decoded.toString('base64') === value ? decoded.length : undefined;
  },
  referenceValue: (value, _depth, _pathBytes, project) => {
    const root = `${documentsRoot(project)}/`;
    if (typeof value !== 'string' || bytes(value) > MAX_DOCUMENT_NAME || !value.startsWith(root)) return undefined;
    const path = value.slice(root.length);
    return isDocumentPath(path) ? nameSize(path) : undefined;
  },
  geoPointValue: value => sized(isMap(value) && Object.entries(value).every(([key, at]) => (key === 'latitude' && within(at, 90)) || (key === 'longitude' && within(at, 180))), 16),
  arrayValue: (value, depth, pathBytes, project) => {
    if (depth >= MAX_DEPTH || !isMap(value) || Object.keys(value).some(key => key !== 'values')) return undefined;
    const { values = [] } = value;
    if (!Array.isArray(values)) return undefined;
    let size = 0;
    for (const item of values) {
      // Firestore holds no list directly inside a list.
      const each = isMap(item) && !('arrayValue' in item) ? valueSize(item, depth + 1, pathBytes, project) : undefined;
      if (each === undefined) return undefined;
      size += each;
    }
    return size;
  },
  mapValue: (value, depth, pathBytes, project) => {
    if (depth >= MAX_DEPTH || !isMap(value) || Object.keys(value).some(key => key !== 'fields')) return undefined;
    const { fields = {} } = value;
    if (!isMap(fields)) return undefined;
    // The one reserved name Firestore takes: how it writes a vector.
    if ('__type__' in fields) return isVector(fields) ? 8 * (fields.value as { arrayValue: { values: unknown[] } }).arrayValue.values.length : undefined;
    return fieldsSize(fields, depth + 1, pathBytes, project);
  },
};

function valueSize(value: unknown, depth: number, pathBytes: number, project: string): number | undefined {
  if (!isMap(value)) return undefined;
  const [type, ...more] = Object.keys(value);
  const size = !more.length && Object.hasOwn(TYPES, type ?? '') ? TYPES[type](value[type], depth, pathBytes, project) : undefined;
  return size !== undefined && size <= MAX_VALUE ? size : undefined;
}

function fieldsSize(fields: Record<string, unknown>, depth: number, pathBytes: number, project: string): number | undefined {
  let size = 0;
  for (const [name, value] of Object.entries(fields)) {
    // A nested field's path is the names down to it, joined by dots.
    const path = pathBytes + (pathBytes ? 1 : 0) + bytes(name);
    if (name === '' || reserved(name) || !name.isWellFormed() || path > MAX_NAME) return undefined;
    const each = valueSize(value, depth, path, project);
    if (each === undefined) return undefined;
    size += bytes(name) + 1 + each;
  }
  return size;
}

/**
 * Throws unless every document could be written into `project` within Firestore's limits. It
 * names a document by its place in the list, never by anything in it. Index limits depend on
 * the project's settings, so they cannot be checked here.
 */
export function checkDocuments(documents: StoredDocument[], project: string): void {
  const seen = new Set<string>();
  documents.forEach((document: unknown, index) => {
    const fail = (why: string) => new Error(`Document ${index + 1} of ${documents.length} ${why}`);
    if (!isMap(document) || typeof document.path !== 'string' || !isDocumentPath(document.path)
      || bytes(`${documentsRoot(project)}/${document.path}`) > MAX_DOCUMENT_NAME) throw fail('has no well-formed path');
    if (!COLLECTIONS.has(document.path.split('/')[0])) throw fail('is in a collection Julia does not keep');
    if (seen.has(document.path)) throw fail('is in the file twice');
    seen.add(document.path);
    const size = isMap(document.fields) ? fieldsSize(document.fields, 0, 0, project) : undefined;
    if (size === undefined) throw fail('has a field Firestore cannot store');
    if (nameSize(document.path) + size + 32 > MAX_DOCUMENT) throw fail('is larger than Firestore allows');
  });
}

/** Recipes themselves, not the documents kept under one. */
export const recipeCount = (documents: StoredDocument[]) => documents.filter(({ path }) => /^recipes\/[^/]+$/.test(path)).length;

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

/** A file's backup, if it is a whole one. A link is not followed. */
function readBackup(path: string): Backup | undefined {
  try {
    return lstatSync(path).isFile() ? parseBackup(readFileSync(path, 'utf8')) : undefined;
  } catch {
    return undefined;
  }
}

/** The newest daily backup of this project in a folder. */
function newestBackup(directory: string, project: string): Backup | undefined {
  const names = existsSync(directory) ? readdirSync(directory).filter(name => DAILY_NAME.test(name)) : [];
  for (const name of names.toSorted().reverse()) {
    const backup = readBackup(join(directory, name));
    if (backup?.project === project) return backup;
  }
  return undefined;
}

/** Why the file at `path` is not this project's to replace, if there is one and it is not. */
export function replaceRefusal(path: string, project: string): string | undefined {
  if (!lstatSync(path, { throwIfNoEntry: false }) || readBackup(path)?.project === project) return undefined;
  return `${path} is there and is not a backup of ${project}, so it is not replaced`;
}

/**
 * Why a library of `recipes` recipes must not be saved at `path`, if it must not, and the count
 * it was held against. A file is never replaced by one with fewer recipes. Against the last
 * backup, losing all of them or more than a fifth is refused unless `allowShrink`.
 */
export function shrinkCheck(path: string, project: string, recipes: number, allowShrink: boolean): { previous: number | null; refusal?: string } {
  const replaced = readBackup(path);
  if (replaced && recipes < recipeCount(replaced.documents)) {
    const previous = recipeCount(replaced.documents);
    return { previous, refusal: `The library has ${recipes} recipes and ${path} has ${previous}. A backup is never replaced by a smaller one; move it, or give --out` };
  }
  const last = newestBackup(dirname(path), project) ?? replaced;
  const previous = last ? recipeCount(last.documents) : null;
  const lost = (previous ?? 0) - recipes;
  if (!allowShrink && previous && lost > 0 && (recipes === 0 || lost * 5 > previous)) {
    return { previous, refusal: `The library has ${recipes} recipes and the last backup has ${previous}. If they were deleted on purpose, add --allow-shrink` };
  }
  return { previous };
}

/** Whether a path would land in this checkout, or another of this app, by whatever links. */
export function insideCheckout(path: string, checkout: string): boolean {
  let existing = dirname(resolve(path));
  const missing: string[] = [];
  while (!existsSync(existing)) {
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  const own = realpathSync(checkout);
  for (let at = join(realpathSync(existing), ...missing); ; at = dirname(at)) {
    if (at === own) return true;
    try {
      if (existsSync(join(at, '.git')) && JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).name === 'julia-next') return true;
    } catch {
      // No readable package.json: not a checkout of this app.
    }
    if (at === dirname(at)) return false;
  }
}

/** Where the household's backups go, below the home directory. */
export const BACKUP_FOLDER = ['.local', 'state', 'julia-backups'];

/**
 * Deletes old daily backups of `project` from the default folder under `home`. Only whole,
 * checksummed backups of that project go; nothing is deleted if a link is on the way there.
 */
export function prune(home: string, daily: number, project: string): string[] {
  let directory = home;
  for (const part of BACKUP_FOLDER) {
    directory = join(directory, part);
    if (lstatSync(directory).isSymbolicLink()) throw new Error(`${directory} is a link, so nothing is deleted`);
  }
  if (realpathSync(directory) !== join(realpathSync(home), ...BACKUP_FOLDER)) throw new Error(`${directory} is reached through a link, so nothing is deleted`);
  const backups = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && DAILY_NAME.test(entry.name) && readBackup(join(directory, entry.name))?.project === project)
    .map(entry => entry.name);
  return expired(backups, daily).filter(name => {
    // Read again now: the file may not be the one that was listed.
    const path = join(directory, name);
    if (readBackup(path)?.project !== project) return false;
    unlinkSync(path);
    return true;
  });
}
