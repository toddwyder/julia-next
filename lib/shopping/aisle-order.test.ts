import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isStandard, moveAisle, readOrder, STANDARD_ORDER } from './aisle-order.ts';
import { groupList, newItem } from './list.ts';
import { practiceShopping } from './practice.ts';

const items = ['Milk', 'Bananas'].map(name => newItem(name, name, '2026-12-28T00:00:00.000Z')!);
const headings = (order = STANDARD_ORDER) => groupList(items, new Set(), undefined, order).aisles.map(aisle => aisle.id);

test('the list follows the household order, and the standard one until there is one', () => {
  assert.deepEqual(headings(), ['produce', 'dairy']);
  assert.deepEqual(headings(readOrder(undefined)), ['produce', 'dairy']);
  assert.deepEqual(headings(moveAisle(moveAisle(STANDARD_ORDER, 'dairy', -1), 'dairy', -1)), ['dairy', 'produce']);
});

test('an aisle moves one step, and not past either end', () => {
  assert.deepEqual(moveAisle(STANDARD_ORDER, 'meat', -1).slice(0, 3), ['meat', 'produce', 'dairy']);
  assert.deepEqual(moveAisle(STANDARD_ORDER, 'meat', 1).slice(0, 3), ['produce', 'dairy', 'meat']);
  assert.equal(moveAisle(STANDARD_ORDER, 'produce', -1), STANDARD_ORDER);
  assert.equal(moveAisle(STANDARD_ORDER, 'misc', 1), STANDARD_ORDER);
  assert.equal(isStandard(moveAisle(moveAisle(STANDARD_ORDER, 'meat', -1), 'meat', 1)), true);
});

test('a kept order always holds every aisle once', () => {
  const read = readOrder(['dairy', 'garage', 'dairy', 'produce']);
  assert.deepEqual(read.slice(0, 3), ['dairy', 'produce', 'meat']);
  assert.deepEqual([...read].sort(), [...STANDARD_ORDER].sort());
});

test('a preview keeps the order in the browser, and forgets it for the standard one', async () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const seen: string[] = [];
  const source = practiceShopping(storage);
  source.subscribeAisleOrder(order => seen.push(order[0]));
  await source.setAisleOrder(moveAisle(STANDARD_ORDER, 'meat', -1));
  practiceShopping(storage).subscribeAisleOrder(order => seen.push(order[0]));
  await source.setAisleOrder(STANDARD_ORDER);
  assert.deepEqual(seen, ['produce', 'meat', 'meat', 'produce']);
});
