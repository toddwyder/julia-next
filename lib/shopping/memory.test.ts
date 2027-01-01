import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupList, newItem } from './list.ts';
import { aisleMemory, correction, isCorrection, placeOf } from './memory.ts';
import { practiceShopping } from './practice.ts';

const item = (name: string) => newItem(name, name, '2026-12-28T00:00:00.000Z')!;

test('a correction places the same name from then on, whatever its case or plural', () => {
  const memory = aisleMemory([correction('Oat Milk', 'beverages')]);
  assert.equal(placeOf(item('oat milks'), memory), 'beverages');
  assert.equal(placeOf(item('Milk'), memory), 'dairy');
});

test('a later correction replaces the earlier, and a slash makes no path', () => {
  assert.equal(correction('Half/half', 'dairy').id, correction('half/half', 'canned').id);
  assert.ok(!correction('Half/half', 'dairy').id.includes('/'));
});

test('an unknown item is Miscellaneous until a correction or the word list knows it', () => {
  assert.equal(placeOf(item('Gizmo'), new Map()), 'misc');
  assert.equal(placeOf(item('Gizmo'), aisleMemory([correction('gizmo', 'household')])), 'household');
  // Kept as Miscellaneous by an older word list: looked up again.
  assert.equal(placeOf({ name: 'Milk', aisle: 'misc' }, new Map()), 'dairy');
  assert.equal(placeOf({ name: 'Milk', aisle: 'misc' }, aisleMemory([correction('milk', 'misc')])), 'misc');
});

test('the list is grouped by where an item belongs, and the items are left as kept', () => {
  const gizmo = item('Gizmo');
  const memory = aisleMemory([correction('gizmo', 'bakery')]);
  const { aisles } = groupList([gizmo], new Set(), held => placeOf(held, memory));
  assert.deepEqual(aisles.map(aisle => aisle.id), ['bakery']);
  assert.equal(aisles[0].lines[0].items[0], gizmo);
});

test('a preview remembers a correction in the browser', async () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  await practiceShopping(storage).setAisle('Gizmo', 'frozen');
  await practiceShopping(storage).setAisle('gizmos', 'bakery');
  let memory: ReadonlyMap<string, string> = new Map();
  practiceShopping(storage).subscribeAisles(next => { memory = next; });
  assert.deepEqual([...memory], [['gizmo', 'bakery']]);
});

test('the record a name is kept under, and which records are believed', () => {
  // The household's saved corrections are under these ids: another spelling would orphan them.
  assert.deepEqual(correction('2% Milk/Cream', 'dairy'), { id: 'n:2%25 milk%2Fcream', name: '2% milk/cream', aisle: 'dairy' });
  const whole = correction('gizmo', 'bakery');
  for (const wrong of [null, 'gizmo', { ...whole, id: 1 }, { ...whole, name: 1 }, { ...whole, aisle: 'garage' }]) assert.equal(isCorrection(wrong), false, JSON.stringify(wrong));
  assert.equal(aisleMemory([null, whole]).get('gizmo'), 'bakery');
  assert.equal(placeOf({ name: 'Milk', aisle: 'bakery' }, new Map()), 'bakery');
});

// The menu's Move does what a swipe does, so lines of one name in different units move together.
test('a remembered aisle places every line of the name', () => {
  const memory = aisleMemory([correction('milk', 'frozen')]);
  const lines = [item('Milk'), { ...item('milk'), id: 'cups', amount: '2 cups' }];
  assert.deepEqual(groupList(lines, new Set(), one => placeOf(one, memory)).aisles.map(aisle => [aisle.id, aisle.lines.length]), [['frozen', 2]]);
});
