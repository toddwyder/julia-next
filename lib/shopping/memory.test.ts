import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupList, newItem } from './list.ts';
import { aisleMemory, correction, placeOf } from './memory.ts';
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

test('an aisle corrected under one salt name places them all, and the salt one wins', () => {
  // Kept before the four names meant the same.
  const older = { id: 'n:sea salt', name: 'sea salt', aisle: 'condiments' };
  assert.equal(placeOf(item('table salt'), aisleMemory([older])), 'condiments');
  assert.equal(placeOf(item('sea salt'), aisleMemory([correction('salt', 'pantry'), older])), 'pantry');
});
