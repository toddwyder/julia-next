// Opening the library (recipe-index.ts): what it reads, counted, and the entries the app's writes
// leave behind against the emulator's real firestore.rules.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { doc, getDoc, setDoc } from 'firebase/firestore';

import { householdEmulator, KATINA, TODD } from './household-emulator.ts';
import { deleteRecipe } from './recipe-delete.ts';
import { browserMemory, openLibrary, shelfOf, wanted, type Index, type Memory, type Shelf } from './recipe-index.ts';
import type { Recipe } from './recipe-record.js';
import { draftOf } from './recipe-edit.ts';
import { updateRecipe } from './recipe-update.ts';
import { saveRecipe } from './recipes.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const recipe = (id: string, title = id): Recipe => ({ id, title, ingredients: 'salt', steps: 'stir', createdAt: `2026-01-01T00:00:${id.padStart(6, '0').slice(-6)}Z` });

/** A household's library and one device's copy of it, counting what is read from the server. */
function device(size: number) {
  const server = new Map(Array.from({ length: size }, (_, at) => [`r${at}`, recipe(`r${at}`)]));
  const index: Index = Object.fromEntries([...server.keys()].map(id => [id, '1']));
  const cache = new Map<string, Recipe>();
  const reads = { whole: 0, some: [] as string[] };
  const told: [string, string, number?][] = [];
  let memory: Memory | null = null;
  let indexed = true;
  let failing: string | undefined;
  const refuse = () => { if (failing) throw Object.assign(new Error(failing), { code: failing }); };
  const shelf: Shelf = {
    index: async () => { refuse(); return indexed ? { ...index } : null; },
    count: async () => { refuse(); return server.size; },
    cached: async () => [...cache.values()],
    cachedIndex: async () => (indexed ? { ...index } : null),
    some: async ids => {
      reads.some.push(...ids);
      const found = ids.flatMap(id => server.get(id) ?? []);
      for (const one of found) cache.set(one.id, one);
      return found;
    },
    whole: async () => {
      reads.whole += 1;
      for (const one of server.values()) cache.set(one.id, one);
      return [...server.values()];
    },
    plain: async () => [...server.values()],
    repair: async (add, remove) => {
      indexed = true;
      for (const id of add) index[id] = '1';
      for (const id of remove) delete index[id];
    },
  };
  return {
    server, index, cache, reads, told,
    remembered: () => memory,
    forget: () => { cache.clear(); },
    noIndex: () => { indexed = false; for (const id of Object.keys(index)) delete index[id]; },
    fail: (code?: string) => { failing = code; },
    async open(now: number) {
      reads.whole = 0;
      reads.some.length = 0;
      told.length = 0;
      const shown = await openLibrary(shelf, { read: () => memory, write: next => { memory = next; } },
        (outcome, code, count) => told.push([outcome, code, count]), now);
      return shown.map(one => one.title);
    },
  };
}

test('an hour later, with one recipe changed by the other person, one recipe is read and never the whole library', async () => {
  const phone = device(10);
  await phone.open(0);
  assert.equal(phone.reads.whole, 1);
  phone.server.set('r3', recipe('r3', 'Changed'));
  phone.index.r3 = '2';
  const shown = await phone.open(HOUR);
  assert.deepEqual([phone.reads.whole, phone.reads.some], [0, ['r3']]);
  assert.ok(shown.includes('Changed') && !shown.includes('r3'));
  assert.deepEqual(phone.told, [['ok', 'changed', 1]]);
});

test('a recipe the other person adds or deletes is right at the next opening, and newest comes first', async () => {
  const phone = device(4);
  await phone.open(0);
  phone.server.set('r9', recipe('r9'));
  phone.index.r9 = '2';
  assert.deepEqual(await phone.open(1), ['r9', 'r3', 'r2', 'r1', 'r0']);
  assert.deepEqual([phone.reads.whole, phone.reads.some], [0, ['r9']]);
  phone.server.delete('r2');
  delete phone.index.r2;
  assert.deepEqual(await phone.open(2), ['r9', 'r3', 'r1', 'r0']);
  assert.deepEqual([phone.reads.whole, phone.reads.some], [0, []]);
});

test('with no index yet it reads everything and writes one, and the next opening keeps to it', async () => {
  const phone = device(6);
  phone.noIndex();
  await phone.open(0);
  assert.deepEqual(phone.told, [['ok', 'full/first', 6]]);
  assert.deepEqual(Object.keys(phone.index).length, 6);
  // What this device added is read once more: it cannot know the time the server gave it.
  await phone.open(1);
  assert.deepEqual(phone.told, [['ok', 'full/many', 6]]);
  await phone.open(2);
  assert.deepEqual([phone.reads.whole, phone.reads.some], [0, []]);
});

test('a recipe added or deleted by a writer that left the index alone is caught by the count', async () => {
  const phone = device(4);
  await phone.open(0);
  phone.server.set('r8', recipe('r8'));
  assert.ok((await phone.open(1)).includes('r8'));
  assert.deepEqual(phone.told, [['ok', 'full/mismatch', 5]]);
  assert.ok('r8' in phone.index);
  await phone.open(2);
  phone.server.delete('r8');
  assert.ok(!(await phone.open(3)).includes('r8'));
  assert.ok(!('r8' in phone.index));
});

test('an entry with no recipe behind it, though the count agrees, reads everything', async () => {
  const phone = device(4);
  await phone.open(0);
  phone.server.delete('r1');
  phone.server.set('r7', recipe('r7'));
  phone.index.r1 = '2';
  assert.ok((await phone.open(1)).includes('r7'));
  assert.deepEqual(phone.told, [['ok', 'full/mismatch', 4]]);
});

// Accepted, and pinned here: a page from before the release leaves the index alone, so deleting one
// recipe and adding another keeps the count, and neither entry has moved.
test('a delete and an add that both left the index alone show only at the next whole read', async () => {
  const phone = device(4);
  await phone.open(0);
  phone.server.delete('r1');
  phone.server.set('r8', recipe('r8'));
  assert.deepEqual(await phone.open(1), ['r3', 'r2', 'r1', 'r0']);
  assert.deepEqual([phone.reads.whole, phone.reads.some], [0, []]);
  assert.deepEqual((await phone.open(DAY)).toSorted(), ['r0', 'r2', 'r3', 'r8']);
  assert.ok('r8' in phone.index && !('r1' in phone.index));
});

test('everything is read once a day in a device\'s first week, then once a week', async () => {
  const phone = device(3);
  await phone.open(0);
  await phone.open(DAY - 1);
  assert.equal(phone.reads.whole, 0);
  await phone.open(DAY);
  assert.deepEqual(phone.told, [['ok', 'full/daily', 3]]);
  await phone.open(7 * DAY);
  assert.deepEqual(phone.told, [['ok', 'changed', 0]]);
  await phone.open(8 * DAY);
  assert.deepEqual(phone.told, [['ok', 'full/weekly', 3]]);
  await phone.open(14 * DAY);
  assert.equal(phone.reads.whole, 0);
});

test('everything is read when more than half is wanted, not when half is', () => {
  const index = { a: '2', b: '2', c: '1', d: '1' };
  const memory = { seen: { a: '1', b: '1', c: '1', d: '1' }, since: 0, wholeAt: 0 };
  const held = new Set(['a', 'b', 'c', 'd']);
  assert.deepEqual(wanted(index, 4, held, memory, 1), ['a', 'b']);
  assert.equal(wanted({ ...index, c: '2' }, 4, held, memory, 1), 'many');
  assert.equal(wanted(index, 4, new Set(), memory, 1), 'no-cache');
});

test('with no signal it shows what the device holds, without what its index says is gone, and tells nobody', async () => {
  const phone = device(3);
  await phone.open(0);
  delete phone.index.r1;
  phone.fail('unavailable');
  assert.deepEqual(await phone.open(1), ['r2', 'r0']);
  assert.deepEqual(phone.told, []);
});

test('an index the rules refuse is reported, and the library is read as before', async () => {
  const phone = device(3);
  phone.fail('permission-denied');
  assert.equal((await phone.open(0)).length, 3);
  assert.deepEqual(phone.told, [['failed', 'index/permission-denied', undefined]]);
});

test('a browser that denies storage remembers nothing and still opens', () => {
  const memory = browserMemory(() => { throw new Error('denied'); }, 'x');
  assert.equal(memory.read(), null);
  memory.write({ seen: {}, since: 0, wholeAt: 0 });
});

let household: Awaited<ReturnType<typeof householdEmulator>>;
before(async () => { household = await householdEmulator(); });
after(() => household?.stop());
beforeEach(() => household.clear());

const entries = async () => (await getDoc(doc(household.as(KATINA), 'recipeIndex', 'all'))).data()?.v ?? {};
const TYPED = { title: 'Soup', ingredients: 'water', steps: 'Boil.' };

test('keeping, editing and deleting write the recipe\'s entry, and only when something changed', async () => {
  const db = household.as(TODD);
  await saveRecipe(db, 'a-1', TYPED, 'recipes');
  await saveRecipe(db, 'b', TYPED, 'recipes');
  const first = await entries();
  assert.deepEqual(Object.keys(first).sort(), ['a-1', 'b']);
  await saveRecipe(db, 'a-1', TYPED, 'recipes');
  const opened = draftOf(TYPED.title, TYPED);
  await updateRecipe(db, 'a-1', opened, structuredClone(opened));
  assert.deepEqual(await entries(), first);
  await updateRecipe(db, 'a-1', opened, { ...structuredClone(opened), title: 'Broth' });
  const edited = await entries();
  assert.ok(!edited['a-1'].isEqual(first['a-1']));
  assert.ok(edited.b.isEqual(first.b));
  await deleteRecipe(db, 'a-1', 'recipes');
  assert.deepEqual(Object.keys(await entries()), ['b']);
});

// What a delete leaves where there was no index yet: a document that names nothing.
test('an index document without a map reads the whole library and is repaired', async () => {
  const db = household.as(TODD);
  await household.admin(async admin => {
    for (const id of ['a', 'b']) await setDoc(doc(admin, 'recipes', id), recipe(id));
    await setDoc(doc(admin, 'recipeIndex', 'all'), {});
  });
  const told: [string, string, number?][] = [];
  let memory: Memory | null = { seen: {}, since: 0, wholeAt: 0 };
  const shown = await openLibrary(shelfOf(db, 'recipes'), { read: () => memory, write: next => { memory = next; } },
    (outcome, code, count) => told.push([outcome, code, count]), 1);
  assert.deepEqual(shown.map(one => one.id).sort(), ['a', 'b']);
  assert.deepEqual(told, [['ok', 'full/mismatch', 2]]);
  // The list does not wait for the repair.
  for (let tries = 0; Object.keys(await entries()).length < 2 && tries < 100; tries += 1) await new Promise(done => setTimeout(done, 50));
  assert.deepEqual(Object.keys(await entries()).sort(), ['a', 'b']);
});
