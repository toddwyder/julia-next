import assert from 'node:assert/strict';
import test from 'node:test';

import { groupList, isShoppingItem, newItem, type ShoppingItem } from './list.ts';

const item = (id: string, name: string, extra: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id, name, aisle: 'misc', done: false, createdAt: `2026-12-28T00:00:0${id}.000Z`, ...extra,
});

test('a typed name is trimmed, gets its aisle, and a blank one is no item', () => {
  assert.deepEqual(newItem('a', '  Bananas  ', '2026-12-28T00:00:00.000Z'), { id: 'a', name: 'Bananas', aisle: 'produce', done: false, createdAt: '2026-12-28T00:00:00.000Z' });
  assert.equal(newItem('a', '   ', '2026-12-28T00:00:00.000Z'), null);
  assert.equal(newItem('a', 'x'.repeat(300))?.name.length, 200);
  assert.equal(isShoppingItem(newItem('a', 'milk')), true);
});

test('only whole items are read', () => {
  const whole = item('1', 'Milk');
  for (const broken of [null, {}, { ...whole, name: ' ' }, { ...whole, aisle: 'garage' }, { ...whole, done: 'no' }]) {
    assert.equal(isShoppingItem(broken), false, JSON.stringify(broken));
  }
});

test('items are grouped by aisle in the standard order, only non-empty ones, oldest first', () => {
  const grouped = groupList([item('3', 'Soap', { aisle: 'household' }), item('2', 'Kale', { aisle: 'produce' }), item('1', 'Apple', { aisle: 'produce' })], new Set());
  assert.deepEqual(grouped.aisles.map(({ label, items }) => [label, items.map(i => i.name)]), [['Produce', ['Apple', 'Kale']], ['Household & Personal Care', ['Soap']]]);
  assert.deepEqual(grouped.done, []);
});

test('a done item is in the done list, unless it is still lingering in its aisle for Undo', () => {
  const items = [item('1', 'Apple', { aisle: 'produce', done: true }), item('2', 'Kale', { aisle: 'produce', done: true })];
  const grouped = groupList(items, new Set(['2']));
  assert.deepEqual(grouped.aisles.map(a => a.items.map(i => i.name)), [['Kale']]);
  assert.deepEqual(grouped.done.map(i => i.name), ['Apple']);
});

test('the list is laid out on a browser with no toSorted, such as Firefox 111', () => {
  const held = Array.prototype.toSorted;
  // @ts-expect-error taking the method away, as an older browser would
  delete Array.prototype.toSorted;
  try {
    assert.deepEqual(groupList([newItem('a', 'Milk')!], new Set()).aisles.map(aisle => aisle.id), ['dairy']);
  } finally {
    Array.prototype.toSorted = held;
  }
});
