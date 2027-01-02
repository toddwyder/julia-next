import assert from 'node:assert/strict';
import test from 'node:test';

import { lineChange, combine, groupList, isShoppingItem, newItem, sourcesOf, type ShoppingItem } from './list.ts';
import { aisleMemory, correction, placeOf, renamedAisle } from './memory.ts';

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

test('a saved item with one wrong field is left out', () => {
  const whole = item('1', 'Milk', { recipeId: 'r', recipe: 'R', amount: '1 cup', quantity: 0, unit: 'cup' });
  assert.equal(isShoppingItem(whole), true);
  for (const wrong of [{ id: '' }, { id: 1 }, { name: 1 }, { createdAt: 1 }, { recipeId: 1 }, { recipe: 1 }, { amount: 1 }, { unit: 1 }, { quantity: '1' }, { quantity: -1 }]) {
    assert.equal(isShoppingItem({ ...whole, ...wrong }), false, JSON.stringify(wrong));
  }
});

test('one name however its plural ends or its words are spaced', () => {
  for (const [one, other] of [['berry', 'Berries'], ['tomato', 'tomatoes'], ['peach', 'peaches'], ['olive oil', ' olive  oil '], ['egg', 'eggs']]) {
    assert.equal(said([fromRecipe('1', 'A', one, 1, '', '1'), fromRecipe('2', 'B', other, 1, '', '1')]).length, 1, other);
  }
  assert.equal(said([fromRecipe('1', 'A', 'glass noodle', 1, '', '1'), fromRecipe('2', 'B', 'glas noodle', 1, '', '1')]).length, 2);
});

test('weights add up as weights, two halves stay one, and "some" is not added to a number', () => {
  assert.deepEqual(said([fromRecipe('1', 'A', 'flour', 500, 'g', '500 g'), fromRecipe('2', 'B', 'flour', 1, 'kg', '1 kg')]), [['flour', '1,500 g']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'lemon', 0.5, '', '½'), fromRecipe('2', 'B', 'lemon', 0.5, '', '½')]), [['lemon', '1']]);
  assert.deepEqual(said([fromRecipe('1', 'A', 'garlic', 1, 'Clove', '1 Clove'), fromRecipe('2', 'B', 'garlic', 1, 'clove', '1 clove')]).length, 1);
  assert.deepEqual(said([fromRecipe('1', 'A', 'salt', 0, '', ''), fromRecipe('2', 'B', 'salt', 2, '', '2')]).length, 2);
});

test('a ticked recipe item is not added to an open one, and only recipes are named as sources', () => {
  const open = fromRecipe('1', 'Cake', 'flour', 1, 'cup', '1 cup');
  const ticked = { ...fromRecipe('2', 'Bread', 'flour', 1, 'cup', '1 cup'), done: true };
  assert.equal(combine([open, ticked]).length, 2);
  assert.deepEqual(sourcesOf([item('3', 'flour'), item('4', 'salt', { recipeId: 's', recipe: 'Soup' })]), [{ id: '4', recipe: 'Soup', amount: '' }]);
});

test('a row of one item says that item\'s own amount', () => {
  assert.deepEqual(said([item('1', 'salt', { recipeId: 'r', recipe: 'Soup', amount: 'a pinch' })]), [['salt', 'a pinch']]);
});

const pasta = (id: string, name: string, amount: string, quantity: number, extra: Partial<ShoppingItem> = {}) =>
  item(id, name, { recipeId: `r${id}`, recipe: `Recipe ${id}`, amount, quantity, unit: 'g', ...extra });

/** The one line of `items` once its menu has saved `name` and `amount`. */
function saved(items: ShoppingItem[], name: string, amount: string) {
  const [line] = combine(items);
  const fields = lineChange(line, line.items, name, amount)!;
  return { fields, after: combine(items.map(one => ({ ...one, ...fields }))) };
}

test('after a menu change the line says exactly what was typed, and its recipes stay', () => {
  const both = [pasta('1', 'spaghetti', '200 g', 200), pasta('2', 'spaghetti', '100 g', 100)];
  const { fields, after } = saved(both, ' spagetti ', 'one packet');
  assert.deepEqual(fields, { name: 'spagetti', typed: 'one packet', group: '1' });
  assert.deepEqual(after.map(line => [line.name, line.amount, sourcesOf(line.items).map(source => source.amount)]), [['spagetti', 'one packet', ['200 g', '100 g']]]);
  // A rename alone keeps the amount the line showed, and does not add it to another of that name.
  const renamed = saved([pasta('1', 'spagetti', '200 g', 200)], 'spaghetti', '200 g');
  assert.deepEqual(renamed.fields, { name: 'spaghetti', typed: '200 g' });
  assert.deepEqual(combine([...renamed.after[0].items, pasta('3', 'spaghetti', '5 g', 5)]).map(line => line.amount), ['200 g', '5 g']);
});

test('a line said in the plural keeps that name, and one saved as it was or with a blank name is not renamed', () => {
  const lemons = ['1', '2'].map(id => item(id, 'lemon', { recipeId: id, recipe: id, quantity: 1, unit: '', amount: '1' }));
  const [line] = combine(lemons);
  assert.equal(line.name, 'lemons');
  assert.equal(saved(lemons, 'lemons', '3').after[0].name, 'lemons');
  assert.equal(lineChange(line, line.items, 'lemons', line.amount), null);
  assert.equal(lineChange(line, line.items, '  ', line.amount), null);
  // Renamed by the other person while this form was open: a new amount alone keeps their name.
  assert.equal(lineChange(line, lemons.map(one => ({ ...one, name: 'limes' })), 'lemons', '3')?.name, undefined);
});

test('a typed amount shows as typed, an empty one as nothing, and a hand-typed line keeps to itself', () => {
  assert.equal(combine([item('1', 'Eggs', { typed: '', group: '1', amount: '6', edits: 1 })])[0].amount, '');
  assert.equal(combine([item('1', 'lemon', { typed: '3', group: '1', edits: 1 })])[0].name, 'lemon');
});

/** Where a renamed item stands once the menu has saved, and what that taught Julia about the new name. */
function renamed(one: ShoppingItem, to: string, ...remembered: ReturnType<typeof correction>[]) {
  const memory = aisleMemory(remembered);
  const taught = renamedAisle(one, to, memory);
  const after = taught ? aisleMemory([...remembered, correction(to, taught)]) : memory;
  return [placeOf({ ...one, name: to }, after), taught];
}

test('a moved line renamed to a name with no aisle stays put, and a name with an aisle goes to its own', () => {
  const milk = item('1', 'milk', { aisle: 'dairy' });
  const moved = correction('milk', 'frozen');
  assert.deepEqual(renamed(milk, 'gizmo', moved), ['frozen', 'frozen']);
  assert.deepEqual(renamed(milk, 'bread', moved), ['bakery', 'bakery']);
  // Nothing to remember where the line will stand there anyway.
  assert.deepEqual(renamed(milk, 'gizmo'), ['dairy', null]);
  assert.deepEqual(renamed(milk, 'gizmo', moved, correction('gizmo', 'snacks')), ['snacks', null]);
  assert.deepEqual(renamed(item('2', 'mlik', { aisle: 'misc' }), 'milk'), ['dairy', null]);
  // The plural a line said, written as its items' name, is no rename.
  assert.deepEqual(renamed(item('3', 'lemon', { aisle: 'frozen' }), 'lemons'), ['frozen', null]);
});
