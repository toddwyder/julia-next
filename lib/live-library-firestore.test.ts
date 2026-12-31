// The one live listener against the emulator and the real rules (lib/live-library.ts).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { disableNetwork, doc, setDoc, type Firestore } from 'firebase/firestore';

import { householdEmulator, KATINA, STRANGER, TODD } from './household-emulator.ts';
import { forgetLibraries, liveLibrary, type LibraryState, type Surroundings } from './live-library.ts';
import { catchUp, librarySource, saveRecipe } from './recipes.ts';
import { deleteRecipe } from './recipe-delete.ts';

let household: Awaited<ReturnType<typeof householdEmulator>>;
before(async () => { household = await householdEmulator(); });
beforeEach(async () => { await household.clear(); });
afterEach(() => forgetLibraries(null));
after(async () => { await household?.stop(); });

const unwatched: Surroundings = { now: () => 0, watched: () => false, onChange: () => () => {} };
const WORDS = { ingredients: 'flour', steps: 'Cook.' };
const keep = (db: Firestore, id: string) => saveRecipe(db, id, { ...WORDS, title: id }, `2026-01-0${id.length}T00:00:00.000Z`);

/** The one live library of `user`, with every state it showed and every report it made. */
function opened(db: Firestore, user: string) {
  const states: LibraryState<string>[] = [];
  const reports: string[] = [];
  const library = liveLibrary({ project: 'julia', user, collection: 'recipes' }, librarySource(db, 'recipes', recipe => recipe.id, code => { reports.push(code); }), unwatched);
  const stop = library.follow(state => states.push(state));
  return { library, states, reports, stop, now: () => states.at(-1)! };
}

async function until(holds: () => boolean) {
  for (let tries = 0; !holds(); tries += 1) {
    if (tries > 200) throw new Error('it never happened');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
const shows = (list: ReturnType<typeof opened>, ...ids: string[]) => until(() => {
  const state = list.now();
  return state.status === 'ready' && state.recipes.join() === ids.join();
});

test('an open list follows what the other member keeps and deletes, and reading it again is the same list', async () => {
  const todd = household.as(TODD);
  const list = opened(todd, 'todd');
  await shows(list);
  await keep(household.as(KATINA), 'soup');
  await shows(list, 'soup');
  await deleteRecipe(household.as(KATINA), 'soup', 'recipes');
  await shows(list);
  list.stop();
  assert.deepEqual(await list.library.load(), []);
  assert.deepEqual(opened(todd, 'todd').states, [{ status: 'ready', recipes: [] }]);
});

test('a recipe this device kept or deleted a moment ago is in the next answer', async () => {
  const db = household.as(TODD);
  const list = opened(db, 'todd');
  await shows(list);
  await keep(db, 'soup');
  await catchUp(db, 'recipes', 'soup');
  assert.deepEqual(await list.library.load(), ['soup']);
  await deleteRecipe(db, 'soup', 'recipes');
  await catchUp(db, 'recipes', 'soup');
  assert.deepEqual(await list.library.load(), []);
});

test('with no connection a check gets what is held, and a screen with nothing held does not say there are no recipes', async () => {
  const db = household.as(TODD);
  await keep(db, 'soup');
  const list = opened(db, 'todd');
  await shows(list, 'soup');
  await disableNetwork(db);
  assert.deepEqual(await list.library.load(), ['soup']);

  const bare = household.as(KATINA);
  await disableNetwork(bare);
  const empty = opened(bare, 'katina');
  // A Keep looks through nothing and goes on to its own write, which the server decides.
  assert.deepEqual(await empty.library.load(), []);
  await until(() => empty.now().status === 'failed');
  assert.deepEqual(empty.now(), { status: 'failed', code: 'unavailable' });
  assert.deepEqual(empty.reports, []);
});

test('a refused list fails with its code, is reported once, and the next reader is refused afresh', async () => {
  const stranger = household.as(STRANGER);
  const list = opened(stranger, 'stranger');
  await assert.rejects(list.library.load(), { code: 'permission-denied' });
  await until(() => list.now().status === 'failed');
  assert.deepEqual(list.now(), { status: 'failed', code: 'permission-denied' });
  assert.deepEqual(list.reports, ['permission-denied']);
  await assert.rejects(list.library.load(), { code: 'permission-denied' });
});

test('a list refused while it is open keeps what it showed', async () => {
  const db = household.as(TODD);
  await keep(db, 'soup');
  const list = opened(db, 'todd');
  await shows(list, 'soup');
  try {
    await household.publish(rules => rules.replace('allow read, delete: if isHousehold();\n      allow create: if isHousehold() && isCompleteRecipe(id);', 'allow delete: if isHousehold();\n      allow create: if isHousehold() && isCompleteRecipe(id);'));
    // The emulator looks at the rules again for an open listener when something changes.
    await household.admin(all => setDoc(doc(all, 'recipes', 'cake'), { id: 'cake', title: 'cake', createdAt: '2026-02-01T00:00:00.000Z', ...WORDS }));
    await until(() => list.now().status === 'failed');
    assert.deepEqual(list.now(), { status: 'failed', code: 'permission-denied', recipes: ['soup'] });
    assert.deepEqual(list.reports, ['permission-denied']);
  } finally {
    await household.publish(rules => rules);
  }
});

test('another account stops the listener and forgets its recipes', async () => {
  const db = household.as(TODD);
  await keep(db, 'soup');
  const list = opened(db, 'todd');
  await shows(list, 'soup');
  forgetLibraries('katina');
  const heard = list.states.length;
  await setDoc(doc(db, 'recipes', 'cake'), { id: 'cake', title: 'cake', createdAt: '2026-02-01T00:00:00.000Z', ...WORDS });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(list.states.length, heard);
  assert.deepEqual(opened(db, 'todd').states[0], { status: 'waiting' });
});
