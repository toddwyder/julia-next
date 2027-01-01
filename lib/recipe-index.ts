// Opening the library without reading every recipe again (JUL-527). Firestore charges a query over
// the whole collection in full once it has been more than half an hour since it last ran. So one
// document per household says when each recipe was last written, and a device reads only that and
// the recipes it does not already hold.
//
// Whoever writes a recipe writes its entry in the same commit: the screens here, and
// scripts/restore.ts and scripts/smoke.ts. A writer that does not (a page opened before this
// release, a hand edit in the console) is caught where it can be: an added or deleted recipe by the
// count, an edit by the whole read each device still makes now and then.
import {
  collection, deleteField, doc, documentId, getCountFromServer, getDocFromCache, getDocFromServer, getDocsFromCache, getDocsFromServer,
  getDocs, orderBy, query, serverTimestamp, setDoc, where, type Firestore, type Transaction,
} from 'firebase/firestore';

import type { Recipe } from './recipe-record.js';
import { indexFor } from './test-household.ts';

/** The one index document of a household. */
export const INDEX_ID = 'all';
const DAY = 24 * 60 * 60_000;
const WEEK = 7 * DAY;
/** Firestore takes 30 values in one `in`, and 500 server times in one write. */
const IDS_A_QUERY = 30;
const ENTRIES_A_WRITE = 400;

/** Each recipe's id, and the server's time of its last write. */
export type Index = Record<string, string>;
/** What this device remembers: the entry each recipe it holds was fetched at, and when it first and last read them all. */
export type Memory = { seen: Index; since: number; wholeAt: number };
export type Remembered = { read(): Memory | null; write(memory: Memory): void };
/** Why everything was read. */
export type Whole = 'first' | 'mismatch' | 'no-cache' | 'daily' | 'weekly' | 'many';
export type Told = (outcome: 'ok' | 'failed', code: string, count?: number) => void;

/** The reads an opening can make. */
export type Shelf = {
  index(): Promise<Index | null>;
  count(): Promise<number>;
  /** The recipes and the index this device holds, which cost nothing. */
  cached(): Promise<Recipe[]>;
  cachedIndex(): Promise<Index | null>;
  some(ids: string[]): Promise<Recipe[]>;
  whole(): Promise<Recipe[]>;
  /** The whole collection as it was read before there was an index: from this device with no signal. */
  plain(): Promise<Recipe[]>;
  repair(add: string[], remove: string[]): Promise<void>;
};

/** Writes a recipe's entry, or removes it, in the transaction that writes the recipe. */
export function writeEntry(transaction: Transaction, db: Firestore, library: string, id: string, { gone = false } = {}): void {
  // A merge of this one id: nothing this device holds of the rest is ever written back.
  transaction.set(doc(db, indexFor(library), INDEX_ID), { v: { [id]: gone ? deleteField() : serverTimestamp() } }, { merge: true });
}

const newestFirst = (recipes: Recipe[]) => recipes.toSorted((a, b) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const listed = (recipes: Recipe[], index: Index) => newestFirst(recipes.filter(recipe => Object.hasOwn(index, recipe.id)));

const code = (thrown: unknown) => (thrown as { code?: string })?.code ?? 'unknown';

/** Why every recipe has to be read, or the ids that do. */
export function wanted(index: Index, count: number, held: Set<string>, memory: Memory | null, now: number): Whole | string[] {
  const ids = Object.keys(index);
  if (!memory) return 'first';
  if (count !== ids.length) return 'mismatch';
  if (count > 0 && !held.size) return 'no-cache';
  // Once a day in a device's first week, when a page from before the release may still be saving.
  const young = now - memory.since < WEEK;
  if (now - memory.wholeAt >= (young ? DAY : WEEK)) return young ? 'daily' : 'weekly';
  const stale = ids.filter(id => !held.has(id) || memory.seen[id] !== index[id]);
  return stale.length * 2 > ids.length ? 'many' : stale;
}

/** Every recipe of the household, newest first. */
export async function openLibrary(shelf: Shelf, remembered: Remembered, told: Told, now = Date.now()): Promise<Recipe[]> {
  try {
    const [index, count, cached] = await Promise.all([shelf.index(), shelf.count(), shelf.cached()]);
    const memory = remembered.read();
    const held = new Map(cached.map(recipe => [recipe.id, recipe]));
    const need = index ? wanted(index, count, new Set(held.keys()), memory, now) : 'first';
    if (index && Array.isArray(need)) {
      const fetched = need.length ? await shelf.some(need) : [];
      // An id with no recipe behind it: the index is wrong in a way the count could not show.
      if (fetched.length === need.length) {
        for (const recipe of fetched) held.set(recipe.id, recipe);
        if (need.length) remembered.write({ ...memory!, seen: { ...memory!.seen, ...Object.fromEntries(need.map(id => [id, index[id]])) } });
        told('ok', 'changed', need.length);
        return listed([...held.values()], index);
      }
    }
    return await readAll(shelf, remembered, told, index, Array.isArray(need) ? 'mismatch' : need, memory, now);
  } catch (thrown) {
    // With no signal, what this device holds, without the recipes its index says are gone.
    if (code(thrown) === 'unavailable') {
      const [index, cached] = await Promise.all([shelf.cachedIndex(), shelf.cached()]);
      return index ? listed(cached, index) : shelf.plain();
    }
    // Refused or broken: as before there was an index. A failure here too is the caller's to report.
    told('failed', `index/${code(thrown)}`);
    return shelf.plain();
  }
}

async function readAll(shelf: Shelf, remembered: Remembered, told: Told, index: Index | null, why: Whole, memory: Memory | null, now: number) {
  const recipes = await shelf.whole();
  const found = new Set(recipes.map(recipe => recipe.id));
  // Only ids the index held before this read are removed: a recipe kept meanwhile keeps its entry.
  const remove = Object.keys(index ?? {}).filter(id => !found.has(id));
  const add = recipes.map(recipe => recipe.id).filter(id => !Object.hasOwn(index ?? {}, id));
  // The list does not wait for this. What it adds is read once more at the next opening, since
  // this device cannot know what time the server will give it.
  if (add.length || remove.length) shelf.repair(add, remove).catch(thrown => told('failed', `repair/${code(thrown)}`));
  const seen = Object.fromEntries(Object.entries(index ?? {}).filter(([id]) => found.has(id)));
  remembered.write({ seen, since: memory?.since ?? now, wholeAt: now });
  told('ok', `full/${why}`, recipes.length);
  return recipes;
}

const stamp = (value: { seconds?: number; nanoseconds?: number } | null) => `${value?.seconds}.${value?.nanoseconds}`;
const entries = (data: { v?: Record<string, { seconds: number; nanoseconds: number }> } | undefined): Index | null =>
  data ? Object.fromEntries(Object.entries(data.v ?? {}).map(([id, value]) => [id, stamp(value)])) : null;

/** The reads against `library`, the collection the signed-in account keeps its recipes in. */
export function shelfOf(db: Firestore, library: string): Shelf {
  const recipes = collection(db, library);
  const all = query(recipes, orderBy('createdAt', 'desc'));
  const index = doc(db, indexFor(library), INDEX_ID);
  const read = (snapshot: { docs: { data(): unknown }[] }) => snapshot.docs.map(stored => stored.data() as Recipe);
  return {
    index: async () => entries((await getDocFromServer(index)).data()),
    count: async () => (await getCountFromServer(recipes)).data().count,
    cached: async () => read(await getDocsFromCache(all)),
    // unreported: a device that never held the index has nothing to filter by
    cachedIndex: () => getDocFromCache(index).then(stored => entries(stored.data()), () => null),
    some: async ids => {
      const chunks = Array.from({ length: Math.ceil(ids.length / IDS_A_QUERY) }, (_, at) => ids.slice(at * IDS_A_QUERY, (at + 1) * IDS_A_QUERY));
      return (await Promise.all(chunks.map(async chunk => read(await getDocsFromServer(query(recipes, where(documentId(), 'in', chunk))))))).flat();
    },
    // From the server, or not at all: an answer from this device could remove entries that are right.
    whole: async () => read(await getDocsFromServer(all)),
    plain: async () => read(await getDocs(all)),
    repair: async (add, remove) => {
      const changes: [string, unknown][] = [...add.map(id => [id, serverTimestamp()] as [string, unknown]), ...remove.map(id => [id, deleteField()] as [string, unknown])];
      for (let at = 0; at < changes.length; at += ENTRIES_A_WRITE) {
        await setDoc(index, { v: Object.fromEntries(changes.slice(at, at + ENTRIES_A_WRITE)) }, { merge: true });
      }
    },
  };
}

/** What this browser remembers of one household library. */
export function browserMemory(storage: () => Pick<Storage, 'getItem' | 'setItem'>, scope: string): Remembered {
  const key = `julia.recipe-index.v1:${scope}`;
  return {
    read() {
      try {
        const memory = JSON.parse(storage().getItem(key) ?? 'null');
        return memory?.seen && Number.isFinite(memory.since) && Number.isFinite(memory.wholeAt) ? memory : null;
      } catch {
        // unreported: nothing remembered means everything is read, which the event for that says
        return null;
      }
    },
    write(memory) {
      // unreported: as above
      try { storage().setItem(key, JSON.stringify(memory)); } catch {}
    },
  };
}
