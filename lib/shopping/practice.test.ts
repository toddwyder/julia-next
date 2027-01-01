import assert from 'node:assert/strict';
import test from 'node:test';

import { newItem } from './list.ts';
import { PRACTICE_SHOPPING_KEY, practiceShopping } from './practice.ts';

function storage(initial: Record<string, string> = {}) {
  const held = new Map(Object.entries(initial));
  return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value); } };
}

const milk = newItem('milk', 'Milk', '2026-12-28T00:00:00.000Z')!;

test('a practice list is added to, ticked and cleared, and every change is told at once', async () => {
  const kept = storage();
  const source = practiceShopping(kept);
  const seen: unknown[] = [];
  const stop = source.subscribe({ items: items => seen.push(items.map(i => [i.name, i.done])), error: () => assert.fail('error') });
  await source.add(milk);
  await source.setDone(milk, true);
  await source.remove('milk');
  stop();
  await source.add(milk);
  assert.deepEqual(seen, [[], [['Milk', false]], [['Milk', true]], []]);
  assert.deepEqual(practiceShopping(kept).read(), [milk]);
});

test('data it cannot read is reported and never written over', async () => {
  const kept = storage({ [PRACTICE_SHOPPING_KEY]: '{"version":2}' });
  const source = practiceShopping(kept);
  let failed = false;
  source.subscribe({ items: () => assert.fail('items'), error: () => { failed = true; } });
  assert.equal(failed, true);
  await assert.rejects(source.add(milk));
  assert.equal(kept.getItem(PRACTICE_SHOPPING_KEY), '{"version":2}');
});

test('un-ticking an item another tab has cleared puts it back, and ticking it does not', async () => {
  const source = practiceShopping(storage());
  await source.setDone(milk, true);
  assert.deepEqual(source.read(), []);
  await source.setDone({ ...milk, done: true }, false);
  assert.deepEqual(source.read(), [milk]);
});

test('a change counts up on the practice list, and a removed item comes back with Undo', async () => {
  const source = practiceShopping(storage());
  await source.add(milk);
  await source.change(milk, { aisle: 'frozen', name: 'Oat milk' });
  const changed = { ...milk, aisle: 'frozen' as const, name: 'Oat milk', edits: 1 };
  assert.deepEqual(source.read(), [changed]);
  await source.removeItem(changed);
  assert.deepEqual(source.read(), []);
  await source.change(changed, { aisle: 'dairy' });
  assert.deepEqual(source.read(), []);
  await source.setDone(changed, false);
  assert.deepEqual(source.read(), [changed]);
});
