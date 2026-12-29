import assert from 'node:assert/strict';
import test from 'node:test';

import { combine, groupList, isShoppingItem, newItem, sourcesOf, type ShoppingItem } from './list.ts';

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
  assert.deepEqual(grouped.aisles.map(({ label, lines }) => [label, lines.map(i => i.name)]), [['Produce', ['Apple', 'Kale']], ['Household & Personal Care', ['Soap']]]);
  assert.deepEqual(grouped.done, []);
});

test('a done item is in the done list, unless it is still lingering in its aisle for Undo', () => {
  const items = [item('1', 'Apple', { aisle: 'produce', done: true }), item('2', 'Kale', { aisle: 'produce', done: true })];
  const grouped = groupList(items, new Set(['2']));
  assert.deepEqual(grouped.aisles.map(a => a.lines.map(i => i.name)), [['Kale']]);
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

const fromRecipe = (id: string, recipe: string, name: string, quantity: number, unit: string, amount: string): ShoppingItem =>
  item(id, name, { recipeId: recipe, recipe, quantity, unit, amount });
const said = (items: ShoppingItem[]) => combine(items).map(line => [line.name, line.amount]);

test('recipe items of one name are added up when their units fit', () => {
  assert.deepEqual(said([fromRecipe('1', 'Cake', 'flour', 1, 'cup', '1 cup'), fromRecipe('2', 'Bread', 'Flour', 8, 'tablespoons', '8 tablespoons')]), [['flour', '1½ cups']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'beef', 12, 'oz', '12 oz'), fromRecipe('2', 'B', 'beef', 0.5, 'pound', '½ pound')]), [['beef', '1 lb 4 oz']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'milk', 200, 'ml', '200 ml'), fromRecipe('2', 'B', 'milk', 1, 'l', '1 l')]), [['milk', '1,200 ml']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'egg', 1, '', '1'), fromRecipe('2', 'B', 'eggs', 2, '', '2')]), [['eggs', '3']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'garlic', 1, 'clove', '1 clove'), fromRecipe('2', 'B', 'garlic', 2, 'cloves', '2 cloves')]), [['garlic', '3 cloves']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'salt', 0, '', ''), fromRecipe('2', 'B', 'salt', 0, '', '')]), [['salt', '']]);
});

test('recipe items stay separate when their units do not fit', () => {
  assert.deepEqual(said([
    fromRecipe('1', 'A', 'butter', 1, 'cup', '1 cup'), fromRecipe('2', 'B', 'butter', 4, 'oz', '4 oz'),
    fromRecipe('3', 'C', 'butter', 2, 'sticks', '2 sticks'), fromRecipe('4', 'D', 'butter', 0, '', ''),
  ]), [['butter', '1 cup'], ['butter', '4 oz'], ['butter', '2 sticks'], ['butter', '']]);
});

test('typed items and lines Julia could not read are never combined', () => {
  const unread = (id: string) => item(id, '2 eggs', { recipeId: 'x', recipe: 'X' });
  assert.equal(combine([item('1', 'milk'), item('2', 'milk'), unread('3'), unread('4')]).length, 4);
});

test('a row says each recipe it came from, and a done one is not added to an open one', () => {
  const items = [fromRecipe('1', 'Cake', 'flour', 1, 'cup', '1 cup'), fromRecipe('2', 'Bread', 'flour', 2, 'cups', '2 cups')];
  assert.deepEqual(sourcesOf(combine(items)[0].items).map(source => `${source.recipe} ${source.amount}`), ['Cake 1 cup', 'Bread 2 cups']);
  const grouped = groupList([items[0], { ...items[1], done: true }], new Set());
  assert.deepEqual([grouped.aisles[0].lines.map(line => line.amount), grouped.done.map(line => line.amount)], [['1 cup'], ['2 cups']]);
});

test('salt, table salt, kosher salt and sea salt are one line, and garlic salt its own', () => {
  const spoon = (id: string, name: string) => item(id, name, { recipeId: `r${id}`, quantity: 1, unit: 'teaspoon', amount: '1 teaspoon' });
  const lines = combine([spoon('1', 'table salt'), spoon('2', 'Kosher salt'), spoon('3', 'sea salts'), spoon('4', 'salt'), spoon('5', 'garlic salt')]);
  assert.deepEqual(lines.map(({ name, items }) => [name, items.length]), [['table salt', 4], ['garlic salt', 1]]);
});
