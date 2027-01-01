import assert from 'node:assert/strict';
import { test } from 'node:test';

import { combine, groupList, newItem, type ShoppingItem } from './list.ts';
import { aisleMemory, correction, isCorrection, lineChange, placeOf } from './memory.ts';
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

const rows = (items: ShoppingItem[]) => combine(items)[0];

test('a changed amount writes no aisle, so the line stays put and a move made meanwhile stays', () => {
  const memory = aisleMemory([correction('milk', 'beverages')]);
  const milk = item('Milk');
  const fields = lineChange(rows([milk]), 'Milk', '2 litres', memory)!;
  assert.deepEqual(fields, { typed: '2 litres', group: 'Milk' });
  assert.equal(placeOf({ ...milk, ...fields }, memory), 'beverages');
});

test('a swipe on the release before, which only remembers the aisle, moves an item changed by hand', () => {
  assert.equal(placeOf({ ...item('Milk'), aisle: 'frozen' }, aisleMemory([correction('milk', 'bakery')])), 'bakery');
});

test('a rename takes the remembered aisle of the new name before the looked-up one', () => {
  const line = rows([item('mlik')]);
  assert.deepEqual(lineChange(line, ' milk ', '', aisleMemory([correction('milk', 'beverages')])), { aisle: 'beverages', name: 'milk' });
  assert.deepEqual(lineChange(line, 'milk', '', new Map()), { aisle: 'dairy', name: 'milk' });
});

test('saving a line as it was changes nothing, and a blank name does not rename', () => {
  const line = rows([item('Milk')]);
  assert.equal(lineChange(line, 'Milk', '', new Map()), null);
  assert.equal(lineChange(line, '  ', '', new Map()), null);
});
