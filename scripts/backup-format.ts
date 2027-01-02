// The backup file, and the parts of `pnpm -s backup` and `pnpm -s restore` that need no network:
// what the file holds, what may be restored from it, and which files may be replaced or deleted.
//
// A document's fields are kept exactly as Firestore's REST API writes them, each value tagged
// with its type ({"integerValue":"5"}, {"doubleValue":5}, {"timestampValue":"…"}). Nothing is
// turned into a JavaScript value on the way, so a restore writes back the same types.
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, fstatSync, linkSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { sendAxiomEvent } from '../lib/delivery-events.ts';

export const SCHEMA_VERSION = 1;
export const PROJECT_ID = /^[a-z][a-z0-9-]{4,29}$/;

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

/** A short name for something that must not be printed, such as a document id made from a title. */
const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);

const onlyKeys = (value: unknown, allowed: string[]) => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).every(key => allowed.includes(key));

/** The moment as `Date.toISOString` writes it, and a real one. */
function isCaptureTime(value: unknown): boolean {
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ? new Date(value) : undefined;
  return time !== undefined && !Number.isNaN(time.getTime()) && time.toISOString() === value;
}

/**
 * Refuses a file that is not a backup of this schema, that changed since it was written, or that
 * holds anything but what a backup holds. No message quotes the file.
 */
export function parseBackup(text: string): Backup {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    throw new Error(`The file is not valid JSON at byte ${brokenAt(text)}`);
  }
  const { sha256, ...content } = (read ?? {}) as Backup;
  if (content.schemaVersion !== SCHEMA_VERSION) throw new Error(`This is not a backup of schema version ${SCHEMA_VERSION}, the one read here`);
  if (digest(content) !== sha256) throw new Error('The SHA-256 does not match: the file is damaged or was edited');
  // `savedAs` is in files an earlier version wrote; nothing reads it now.
  const { savedAs, ...known } = content as Omit<Backup, 'sha256'> & { savedAs?: unknown };
  if (!onlyKeys(known, ['schemaVersion', 'project', 'capturedAt', 'count', 'documents']) || (savedAs !== undefined && typeof savedAs !== 'string')) {
    throw new Error('The file holds something a backup does not');
  }
  if (typeof known.project !== 'string' || !PROJECT_ID.test(known.project)) throw new Error('The file names no valid project');
  if (!isCaptureTime(known.capturedAt)) throw new Error('The file has no valid capture time');
  if (!Array.isArray(known.documents) || known.documents.length !== known.count) throw new Error('The document count does not match the file');
  if (!known.documents.every(document => onlyKeys(document, ['path', 'fields']))) throw new Error('A document in the file holds something a backup does not');
  return { ...content, sha256 };
}

/** The top-level collections a backup may hold. A new one is added here, or backups fail. */
const COLLECTIONS = new Set(['aisleOrder', 'aisles', 'household', 'recipes', 'shopping', 'staples']);

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const within = (value: unknown, limit: number) => typeof value === 'number' && Math.abs(value) <= limit;
const bytes = (text: string) => Buffer.byteLength(text);
const reserved = (name: string) => /^__.*__$/.test(name);

/** The largest request body this sends: under Firestore's 10 MiB. */
export const MAX_REQUEST = 9_000_000;

/** One document as a commit carries it. */
export const writeOf = (project: string, { path, fields }: StoredDocument) => ({ update: { name: `${documentsRoot(project)}/${path}`, fields } });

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
export function isTimestamp(value: unknown): boolean {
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
    // Written out as a request it can be many times its size in Firestore.
    if (Buffer.byteLength(canonical({ writes: [writeOf(project, document as StoredDocument)] })) > MAX_REQUEST) {
      throw fail(`is too large to send in one request (id hash ${shortHash(document.path)})`);
    }
  });
}

/** Recipes themselves, not the documents kept under one. */
const recipePaths = (documents: StoredDocument[]) => documents.map(({ path }) => path).filter(path => /^recipes\/[^/]+$/.test(path));
export const recipeCount = (documents: StoredDocument[]) => recipePaths(documents).length;

export const documentsRoot = (project: string) => `projects/${project}/databases/(default)/documents`;

/**
 * The write that gives recipes their entry in the household's index (lib/recipe-index.ts), at the
 * server's time, or takes it away. It goes in the commit that writes or deletes them.
 */
export function entryWrite(project: string, index: string, ids: string[], { gone = false } = {}) {
  const fields = ids.map(id => `v.\`${id.replace(/[\\`]/g, '\\$&')}\``);
  return {
    update: { name: `${documentsRoot(project)}/${index}/all`, fields: {} },
    // The mask keeps the other entries: with none, the document would be replaced.
    updateMask: { fieldPaths: gone ? fields : [] },
    ...(gone ? {} : { updateTransforms: fields.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) }),
  };
}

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

/** `julia-2026-12-27.json`, then `-2`, `-3` for the later runs of that day. */
const DAILY_NAME = /^julia-(\d{4}-\d{2}-\d{2})(?:-([2-9]|[1-9]\d+))?\.json$/;
/** A copy not yet given its name. */
const DRAFT_NAME = /^\.julia-draft-[0-9a-f]{16}\.tmp$/;

const dayOf = (name: string) => DAILY_NAME.exec(name)?.[1];
const runOf = (name: string) => Number(DAILY_NAME.exec(name)?.[2] ?? 1);
const dailyNames = (directory: string) => (existsSync(directory) ? readdirSync(directory).filter(name => DAILY_NAME.test(name)) : []);

/** The names a new backup of `date` may take, each later than any there is. */
export function* freeNames(directory: string, date: string): Generator<string> {
  const last = Math.max(0, ...dailyNames(directory).filter(name => dayOf(name) === date).map(runOf));
  for (let run = last + 1; run < last + 100; run += 1) yield run === 1 ? `julia-${date}.json` : `julia-${date}-${run}.json`;
}

/**
 * Saves under the first of `names` that is free, whole or not at all and readable by this user
 * alone, and returns the path. Nothing that exists is ever replaced: linking fails if the name is
 * taken, even by a file that appeared a moment ago.
 */
export function publish(directory: string, names: Iterable<string>, text: (name: string) => string): string | undefined {
  for (const name of names) {
    const draft = join(directory, `.julia-draft-${randomBytes(8).toString('hex')}.tmp`);
    try {
      writeFileSync(draft, text(name), { mode: 0o600, flag: 'wx' });
      chmodSync(draft, 0o600);
      linkSync(draft, join(directory, name));
      return join(directory, name);
    } catch (thrown) {
      if ((thrown as NodeJS.ErrnoException).code !== 'EEXIST') throw thrown;
    } finally {
      rmSync(draft, { force: true });
    }
  }
  return undefined;
}

/** Removes the copies a crashed run left. Only for whoever holds the folder's lock. */
export function removeDrafts(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && DRAFT_NAME.test(entry.name)) rmSync(join(directory, entry.name), { force: true });
  }
}

/** The Monday that starts a date's week. */
function week(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/**
 * The backups to delete: not of one of the newest `daily` days, and not of the newest day of one
 * of the four most recent weeks before those. A day that is kept keeps all its runs.
 */
export function expired(names: string[], daily: number, weekly = 4): string[] {
  const days = [...new Set(names.flatMap(name => dayOf(name) ?? []))].toSorted().reverse();
  const weeks = new Map<string, string>();
  for (const day of days.slice(daily)) {
    if (!weeks.has(week(day)) && weeks.size < weekly) weeks.set(week(day), day);
  }
  const keep = new Set([...days.slice(0, daily), ...weeks.values()]);
  return names.filter(name => DAILY_NAME.test(name) && !keep.has(dayOf(name)!));
}

/** A file's backup, if it is a whole one. A link is not followed. */
function readBackup(path: string): Backup | undefined {
  try {
    return lstatSync(path).isFile() ? parseBackup(readFileSync(path, 'utf8')) : undefined;
  } catch {
    return undefined;
  }
}

/** The newest whole backup of this project in a folder, whatever the file is called. */
export function newestBackup(directory: string, project: string): Backup | undefined {
  let newest: Backup | undefined;
  for (const entry of existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : []) {
    const backup = entry.isFile() ? readBackup(join(directory, entry.name)) : undefined;
    if (backup?.project === project && (!newest || backup.capturedAt > newest.capturedAt)) newest = backup;
  }
  return newest;
}

/**
 * How a library's recipes compare with those of the newest backup in the folder: `gone` counts the
 * recipes in that backup that are not here now, however many others there are. Both are null with
 * no backup to compare.
 *
 * Unless `allowShrink`, a library with no recipes is refused, and so is one with over a fifth fewer
 * recipes than that backup.
 */
export function shrinkCheck(directory: string, project: string, documents: StoredDocument[], allowShrink: boolean): { previous: number | null; gone: number | null; refusal?: string } {
  const last = newestBackup(directory, project);
  const recipes = recipeCount(documents);
  const here = new Set(recipePaths(documents));
  const before = last ? recipePaths(last.documents) : null;
  const previous = before ? before.length : null;
  const gone = before ? before.filter(path => !here.has(path)).length : null;
  const shrunk = recipes === 0 || (previous !== null && (previous - recipes) * 5 > previous);
  if (!allowShrink && shrunk) {
    return { previous, gone, refusal: `The library has ${recipes} recipes and the last backup has ${previous ?? 'none to compare'}. If they were deleted on purpose, add --allow-shrink` };
  }
  return { previous, gone };
}

/** The event that says how a household backup ended: counts only, never an id or a title. */
export const backupEvent = (exit: number, gone: number | null | undefined, options: Parameters<typeof sendAxiomEvent>[3]) =>
  sendAxiomEvent('julia-next.backup', ['action', 'outcome', 'code', 'gone'], { action: 'backup', outcome: exit ? 'failed' : 'ok', code: `exit-${exit}`, gone }, options);

/**
 * A folder held open. `at` reaches that very folder even if its path is later given to another,
 * so nothing is ever written or deleted in a replacement; `replaced` says whether that happened.
 */
export type Folder = { path: string; at: string; replaced: () => boolean; close: () => void };

export function openFolder(path: string): Folder {
  const held = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  return {
    path,
    at: `/proc/self/fd/${held}`,
    replaced: () => {
      const now = statSync(path, { throwIfNoEntry: false });
      const then = fstatSync(held);
      return !now || now.dev !== then.dev || now.ino !== then.ino;
    },
    close: () => closeSync(held),
  };
}

/** Which files this tool wrote into a folder, each with the checksum it wrote. */
const RECORD = '.julia-written.json';

function writtenHere(directory: string): Record<string, string> {
  const path = join(directory, RECORD);
  if (!lstatSync(path, { throwIfNoEntry: false })) return {};
  try {
    const { julia, files } = JSON.parse(readFileSync(path, 'utf8'));
    if (julia === 'written' && typeof files === 'object' && files !== null) return files as Record<string, string>;
  } catch {
    // Not JSON: not this tool's record either.
  }
  throw new Error(`${join(directory, RECORD)} is not this tool's record of what it wrote; it is left alone`);
}

/** Replaces the record, which is this tool's own file, whole or not at all. */
function saveRecord(directory: string, files: Record<string, string>): void {
  const draft = join(directory, `.julia-draft-${randomBytes(8).toString('hex')}.tmp`);
  try {
    writeFileSync(draft, canonical({ julia: 'written', files }), { mode: 0o600, flag: 'wx' });
    renameSync(draft, join(directory, RECORD));
  } finally {
    rmSync(draft, { force: true });
  }
}

export function record(directory: string, name: string, sha256: string): void {
  saveRecord(directory, { ...writtenHere(directory), [name]: sha256 });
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
 * Deletes old daily backups from the default folder under `home`: only those recorded as written
 * there, still holding what was written. Anything else stays, a copy brought in from elsewhere
 * included, and nothing is deleted if a link is on the way or the folder is no longer `held`.
 */
export function prune(home: string, daily: number, project: string, held?: Folder): string[] {
  let directory = home;
  for (const part of BACKUP_FOLDER) {
    directory = join(directory, part);
    if (lstatSync(directory).isSymbolicLink()) throw new Error(`${directory} is a link, so nothing is deleted`);
  }
  if (realpathSync(directory) !== join(realpathSync(home), ...BACKUP_FOLDER)) throw new Error(`${directory} is reached through a link, so nothing is deleted`);
  const folder = held ?? openFolder(directory);
  try {
    const unchanged = () => {
      if (folder.replaced()) throw new Error(`${directory} was replaced during the run, so nothing more is deleted`);
    };
    unchanged();
    const written = writtenHere(folder.at);
    const ours = (name: string) => {
      const backup = readBackup(join(folder.at, name));
      return backup?.project === project && backup.sha256 === written[name];
    };
    const backups = Object.keys(written).filter(name => DAILY_NAME.test(name) && ours(name));
    const deleted = expired(backups, daily).filter(name => {
      // Looked at again now: neither the folder nor the file may be the one that was listed.
      unchanged();
      if (!ours(name)) return false;
      unlinkSync(join(folder.at, name));
      return true;
    });
    for (const name of deleted) delete written[name];
    if (deleted.length) saveRecord(folder.at, written);
    return deleted;
  } finally {
    if (!held) folder.close();
  }
}
