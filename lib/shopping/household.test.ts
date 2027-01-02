// The household's real list, lib/shopping/household.ts, as two phones use it, against this run's own
// Firestore emulator and the real firestore.rules. The browser specs
// (.agents/skills/verify-julia/tests/household/shopping.e2e.ts)
// drive one phone, with the other person's changes written past the rules; here both are the app.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { disableNetwork, doc, enableNetwork, getDoc, setDoc, updateDoc } from 'firebase/firestore';

import { householdEmulator, KATINA, STRANGER, TODD, type Person } from '../household-emulator.ts';
import { STANDARD_ORDER } from './aisle-order.ts';
import { checkUnsent, householdShopping } from './household.ts';
import { newItem, type ShoppingItem } from './list.ts';
import type { ShoppingSource, Staple } from './source.ts';

let household: Awaited<ReturnType<typeof householdEmulator>>;
const stops: (() => void)[] = [];
const kept = new Map<string, string>();
before(async () => {
  household = await householdEmulator();
  // What the list asks of the browser: somewhere to note changes not yet sent, and word of the page
  // going away and coming back.
  const listening = { addEventListener: () => {}, removeEventListener: () => {} };
  Object.assign(globalThis, {
    window: { ...listening, localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } },
    document: { ...listening, visibilityState: 'visible' },
  });
});
after(() => household?.stop());
beforeEach(async () => {
  stops.splice(0).forEach(stop => stop());
  kept.clear();
  await household.clear();
});

function phone(person: Person) {
  const db = household.as(person);
  const reports: string[] = [];
  const source = householdShopping(db, person.uid, action => { reports.push(action); });
  return { db, reports, source };
}

/** Waits for a listener to show what is wanted, and says what it last showed when it never does. */
async function shows<T>(read: () => T, wanted: T) {
  const until = Date.now() + 10_000;
  for (;;) {
    try {
      return assert.deepEqual(read(), wanted);
    } catch (different) {
      if (Date.now() > until) throw different;
      await new Promise(done => setTimeout(done, 25));
    }
  }
}

/** What one phone's list shows, by name, ticked ones marked. */
function watch(source: ShoppingSource) {
  let shown: string[] = [];
  stops.push(source.subscribe({ items: items => { shown = items.map(item => `${item.name}${item.done ? ' (done)' : ''}`).sort(); }, error: () => { shown = ['could not open']; } }));
  return () => shown;
}

const item = (name: string): ShoppingItem => newItem(name.toLowerCase(), name)!;

test('what one person adds, ticks and clears shows on the other\'s list', async () => {
  const todd = phone(TODD);
  const katina = phone(KATINA);
  const seen = watch(katina.source);
  const milk = item('Milk');
  await todd.source.add(milk);
  await shows(seen, ['Milk']);
  await todd.source.setDone(milk, true);
  await shows(seen, ['Milk (done)']);
  await todd.source.setDone({ ...milk, done: true }, false);
  await shows(seen, ['Milk']);
  await todd.source.setDone(milk, true);
  await todd.source.remove('milk');
  await shows(seen, []);
  assert.deepEqual([todd.reports, katina.reports], [[], []]);
});

test('clearing an item the other phone has un-ticked meanwhile keeps it and reports no problem', async () => {
  const todd = phone(TODD);
  const katina = phone(KATINA);
  const bagels = item('Bagels');
  await todd.source.add(bagels);
  await todd.source.setDone(bagels, true);
  const [mine, theirs] = [watch(todd.source), watch(katina.source)];
  await shows(mine, ['Bagels (done)']);
  await shows(theirs, ['Bagels (done)']);
  await disableNetwork(todd.db);
  const cleared = todd.source.remove('bagels');
  await katina.source.setDone({ ...bagels, done: true }, false);
  await enableNetwork(todd.db);
  await cleared;
  await shows(mine, ['Bagels']);
  await shows(theirs, ['Bagels']);
  assert.deepEqual([todd.reports, katina.reports], [[], []]);
});

test('changes both people make before either hears of the other all survive', async () => {
  const todd = phone(TODD);
  const katina = phone(KATINA);
  await todd.source.add(item('Milk'));
  await todd.source.add(item('Jam'));
  const [mine, theirs] = [watch(todd.source), watch(katina.source)];
  await shows(theirs, ['Jam', 'Milk']);
  await Promise.all([disableNetwork(todd.db), disableNetwork(katina.db)]);
  const writes = [
    todd.source.add(item('Eggs')), todd.source.setDone(item('Milk'), true), todd.source.setDone(item('Jam'), true),
    katina.source.add(item('Rice')), katina.source.setDone(item('Jam'), true),
  ];
  await Promise.all([enableNetwork(todd.db), enableNetwork(katina.db)]);
  await Promise.all(writes);
  const both = ['Eggs', 'Jam (done)', 'Milk (done)', 'Rice'];
  await shows(mine, both);
  await shows(theirs, both);
  // Both clear what is ticked, neither knowing the other has.
  await Promise.all([disableNetwork(todd.db), disableNetwork(katina.db)]);
  const cleared = [todd.source.remove('jam'), todd.source.remove('milk'), katina.source.remove('jam')];
  await Promise.all([enableNetwork(todd.db), enableNetwork(katina.db)]);
  await Promise.all(cleared);
  await shows(mine, ['Eggs', 'Rice']);
  await shows(theirs, ['Eggs', 'Rice']);
  assert.deepEqual([todd.reports, katina.reports], [[], []]);
});

test('the pantry, a corrected aisle and the aisle order reach the other person', async () => {
  const todd = phone(TODD);
  const katina = phone(KATINA);
  let pantry: string[] = [];
  let aisles: [string, string][] = [];
  let order: readonly string[] = [];
  stops.push(
    katina.source.subscribeStaples({ staples: staples => { pantry = staples.map(staple => staple.name); }, error: () => { pantry = ['could not open']; } }),
    katina.source.subscribeAisles(memory => { aisles = [...memory].sort(); }),
    katina.source.subscribeAisleOrder(next => { order = next; }),
  );
  const staple = (id: string, name: string, second: number): Staple => ({ id, name, createdAt: `2026-12-28T00:00:0${second}.000Z` });
  // Ids in the other order, so that only the day they were added puts Salt first.
  await todd.source.addStaple(staple('b', 'Salt', 1));
  await todd.source.addStaple(staple('a', 'Oil', 2));
  await shows(() => pantry, ['Salt', 'Oil']);
  await todd.source.removeStaple('b');
  await shows(() => pantry, ['Oil']);
  await Promise.all([todd.source.setAisle('Gizmo', 'bakery'), katina.source.setAisle('Tofu', 'produce')]);
  await shows(() => aisles, [['gizmo', 'bakery'], ['tofu', 'produce']]);
  const walked = ['bakery', ...STANDARD_ORDER.filter(aisle => aisle !== 'bakery')] as typeof STANDARD_ORDER;
  await todd.source.setAisleOrder(walked);
  await shows(() => order, walked);
  await todd.source.setAisleOrder(STANDARD_ORDER);
  await shows(() => order, STANDARD_ORDER);
  assert.deepEqual([todd.reports, katina.reports], [[], []]);
});

test('a saved item or staple that cannot be read is left out, and the rest still shows', async () => {
  const todd = phone(TODD);
  // Stored before the phone listens, so that the good and the broken arrive together.
  await household.admin(async db => {
    await setDoc(doc(db, 'shopping', 'milk'), item('Milk'));
    await setDoc(doc(db, 'shopping', 'broken'), { name: 'Broken' });
    await setDoc(doc(db, 'staples', 's'), { id: 's', name: 'Salt', createdAt: '2026-12-28T00:00:00.000Z' });
    await setDoc(doc(db, 'staples', 'broken'), { name: 'Broken' });
  });
  const seen = watch(todd.source);
  let pantry: string[] = [];
  stops.push(todd.source.subscribeStaples({ staples: staples => { pantry = staples.map(staple => staple.name); }, error: () => {} }));
  await shows(seen, ['Milk']);
  await shows(() => pantry, ['Salt']);
});

test('voice adding\'s state reaches the screen, and one it cannot read says nothing', async () => {
  const todd = phone(TODD);
  const status = { startedAt: '2026-12-28T00:00:00.000Z', needsPerson: true };
  const write = (value: object) => household.admin(db => setDoc(doc(db, 'keepSync', 'status'), value));
  let said: unknown = 'nothing yet';
  await write(status);
  stops.push(todd.source.subscribeKeep!(next => { said = next; }));
  await shows(() => said, status);
  await write({ needsPerson: 'yes' });
  await shows(() => said, null);
});

test('a read or a change the database refuses is reported by what it was, never dropped quietly', async () => {
  // An account the rules refuse stands for any refusal.
  const refused = phone(STRANGER);
  let failures = 0;
  const failed = () => { failures += 1; };
  stops.push(
    refused.source.subscribe({ items: () => assert.fail('items'), error: failed }),
    refused.source.subscribeStaples({ staples: () => assert.fail('staples'), error: failed }),
    refused.source.subscribeAisles(() => assert.fail('aisles')),
    refused.source.subscribeAisleOrder(() => assert.fail('order')),
    refused.source.subscribeKeep!(() => assert.fail('keep')),
  );
  await shows(() => [...refused.reports].sort(), ['keep-sync', 'shopping-aisle', 'shopping-aisle-order', 'shopping-staples', 'shopping-sync']);
  assert.equal(failures, 2);
  refused.reports.length = 0;
  await assert.rejects(refused.source.add(item('Milk')));
  await assert.rejects(refused.source.addStaple({ id: 's', name: 'Salt', createdAt: '2026-12-28T00:00:00.000Z' }));
  await assert.rejects(refused.source.removeStaple('s'));
  await assert.rejects(refused.source.setAisle('Gizmo', 'bakery'));
  await assert.rejects(refused.source.setAisleOrder(STANDARD_ORDER));
  assert.deepEqual(refused.reports, ['shopping-add', 'shopping-staples', 'shopping-staples', 'shopping-aisle', 'shopping-aisle-order']);
});

/** The whole items one phone shows, as it would hand them back. */
function held(source: ShoppingSource) {
  let items: ShoppingItem[] = [];
  stops.push(source.subscribe({ items: next => { items = next; }, error: () => {} }));
  return (name: string) => items.find(one => one.name === name)!;
}

const stored = async (id: string) => {
  let data: Record<string, unknown> | undefined;
  await household.admin(async db => { data = (await getDoc(doc(db, 'shopping', id))).data(); });
  return data;
};

/** Both phones, one item on both lists. */
async function bothWith(name: string) {
  const todd = phone(TODD);
  const katina = phone(KATINA);
  const [mine, theirs] = [held(todd.source), held(katina.source)];
  const seen = [watch(todd.source), watch(katina.source)] as const;
  await todd.source.add(item(name));
  await shows(seen[1], [name]);
  await shows(seen[0], [name]);
  return { todd, katina, mine, theirs, seen };
}

const reports = (...phones: { reports: string[] }[]) => phones.flatMap(one => one.reports);

/** A removal from a line's menu: a tick at once, and the delete once its Undo is past. */
const removed = async (source: ShoppingSource, one: ShoppingItem) => {
  await source.setDone(one, true);
  await source.remove(one.id);
};

test('an item removed from a line is gone for everyone and stores nothing, and the same name can be added again', async () => {
  const { todd, katina, mine, seen } = await bothWith('Milk');
  await removed(todd.source, mine('Milk'));
  await shows(seen[1], []);
  assert.equal(await stored('milk'), undefined);
  await katina.source.add(newItem('again', 'Milk')!);
  await shows(seen[0], ['Milk']);
  assert.deepEqual(reports(todd, katina), []);
});

test('what the other person un-ticks before the delete stays, with nothing reported', async () => {
  const { todd, katina, mine, theirs, seen } = await bothWith('Milk');
  await todd.source.setDone(mine('Milk'), true);
  await shows(seen[1], ['Milk (done)']);
  await katina.source.setDone(theirs('Milk'), false);
  await shows(seen[0], ['Milk']);
  await todd.source.remove('milk');
  await shows(seen[0], ['Milk']);
  assert.equal((await stored('milk'))?.done, false);
  assert.deepEqual(reports(todd, katina), []);
});

test('the Undo of a removal writes the tick alone, and the whole item as last seen where it has been cleared', async () => {
  const { todd, katina, mine, theirs, seen } = await bothWith('Milk');
  await todd.source.setDone(mine('Milk'), true);
  await katina.source.change([theirs('Milk')], { name: 'Oat milk' });
  await shows(seen[0], ['Oat milk (done)']);
  await todd.source.setDone(mine('Oat milk'), false);
  await shows(seen[1], ['Oat milk']);
  await todd.source.setDone(mine('Oat milk'), true);
  await shows(seen[1], ['Oat milk (done)']);
  const last = mine('Oat milk');
  await katina.source.remove('milk');
  await shows(seen[0], []);
  await todd.source.setDone(last, false);
  await shows(seen[1], ['Oat milk']);
  assert.equal((await stored('milk'))?.edits, 1);
  assert.deepEqual(reports(todd, katina), []);
});

test('a menu change writes every item of the line or none, and one report says so', async () => {
  const { todd, katina, mine, seen } = await bothWith('Milk');
  await todd.source.add(item('Oats'));
  await shows(seen[0], ['Milk', 'Oats']);
  const both = [mine('Milk'), mine('Oats')];
  await todd.source.change(both, { name: 'Muesli', typed: '1 box', group: 'milk' });
  await shows(seen[1], ['Muesli', 'Muesli']);
  assert.deepEqual([(await stored('milk'))?.edits, (await stored('oats'))?.typed], [1, '1 box']);
  await todd.source.setDone(item('Milk'), true);
  await todd.source.remove('milk');
  await assert.rejects(katina.source.change(both, { name: 'Granola' }));
  assert.equal((await stored('oats'))?.name, 'Muesli');
  assert.deepEqual([todd.reports, katina.reports], [[], ['shopping-edit']]);
  // With every one of them gone, nothing was lost.
  await katina.source.change([item('Milk')], { name: 'Granola' });
  assert.deepEqual(katina.reports, ['shopping-edit']);
});

test('after a reload a change that never left is sent if nobody has changed the item since, and is otherwise reported once', async () => {
  const { todd } = await bothWith('Milk');
  await todd.source.add(item('Jam'));
  await household.admin(db => updateDoc(doc(db, 'shopping', 'jam'), { name: 'Plum jam', edits: 1 }));
  const note = (id: string, name: string) => ({ key: id, uid: TODD.uid, page: 'before', id, op: 'edit', edit: { fields: { name }, edits: 0 } });
  kept.set('julia.unsent-shopping.v1', JSON.stringify([note('milk', 'Oat milk'), note('jam', 'Fig jam')]));
  const told: string[] = [];
  await checkUnsent(todd.db, window.localStorage, TODD.uid, action => { told.push(action); });
  assert.deepEqual([(await stored('milk'))?.name, (await stored('jam'))?.name, told], ['Oat milk', 'Plum jam', ['shopping-edit']]);
  assert.equal(kept.has('julia.unsent-shopping.v1'), false);
});

test('an un-tick from a row that has not heard of a rename keeps the new name', async () => {
  const { todd, katina, mine, theirs, seen } = await bothWith('Milk');
  const stale = mine('Milk');
  await katina.source.change([theirs('Milk')], { name: 'Oat milk' });
  await todd.source.setDone(stale, true);
  await shows(seen[1], ['Oat milk (done)']);
  await todd.source.setDone(stale, false);
  await shows(seen[1], ['Oat milk']);
  assert.deepEqual(reports(todd, katina), []);
});
