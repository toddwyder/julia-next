import assert from 'node:assert/strict';
import test from 'node:test';

import { isStaple, itemsFromRecipe, type Addable } from './from-recipe.ts';

const read: Addable = {
  id: 'r1', title: 'Soup',
  content: {
    kind: 'written',
    ingredients: 'For the soup:\n2 cups chicken stock\n1 can diced tomatoes (14 oz)\nsalt to taste\n2 eggs',
    reading: {
      version: 1, steps: [],
      ingredients: [
        { id: 'h', line: 0, quantity: null, unit: null, name: 'For the soup', notes: 'heading' },
        { id: 'a', line: 1, quantity: 2, unit: 'cups', name: 'chicken stock', notes: null },
        { id: 'b', line: 2, quantity: 1, unit: 'can', name: 'diced tomatoes', notes: '14 oz' },
        { id: 'c', line: 3, quantity: null, unit: null, name: 'salt', notes: 'to taste' },
        { id: 'd', line: 4, quantity: 2, unit: null, name: 'egg', notes: null },
      ],
    },
  },
};
const said = (recipe: Addable, factor: number, system?: 'metric') =>
  itemsFromRecipe(recipe, factor, system).map(({ name, amount, quantity, unit }) => [name, amount, quantity, unit]);

test('a read recipe gives its ingredients at the chosen size, without its headings', () => {
  assert.deepEqual(said(read, 2), [
    ['chicken stock', '4 cups', 4, 'cups'], ['diced tomatoes (14 oz)', '2 cans', 2, 'can'], ['salt', undefined, 0, ''], ['eggs', '4', 4, ''],
  ]);
  const [item] = itemsFromRecipe(read, 1);
  assert.deepEqual([item.recipeId, item.recipe, item.aisle], ['r1', 'Soup', 'canned']);
});

test('in metric the amount and the number it is added up by are both metric', () => {
  assert.deepEqual(said(read, 1, 'metric')[0], ['chicken stock', '473 ml', 473.176473, 'ml']);
});

test('a linked recipe gives the measure the recipe screen shows', () => {
  const linked: Addable = {
    id: 'l', title: 'Bread',
    content: {
      kind: 'linked', baseServings: 2, steps: [],
      ingredients: [
        { id: 'f', name: 'flour', amount: { us: { value: 1, unit: 'cup' }, metric: { value: 125, unit: 'gram' } } },
        { id: 'e', name: 'egg', amount: { us: { value: 1, unit: 'each' } } },
        { id: 's', name: 'salt', amount: { text: 'a pinch' } },
      ],
    },
  };
  assert.deepEqual(said(linked, 2), [['flour', '2 cups', 2, 'cup'], ['egg', '2', 2, ''], ['salt', 'a pinch', undefined, undefined]]);
  assert.deepEqual(said(linked, 1, 'metric')[0], ['flour', '125 g', 125, 'g']);
});

test('a recipe nobody read puts its lines on as they are said, never to be added up', () => {
  const unread: Addable = { id: 'u', title: 'Old card', content: { kind: 'written', ingredients: 'Sauce:\n1 cup milk\n\n2 eggs' } };
  assert.deepEqual(said(unread, 2), [['2 cups milk', undefined, undefined, undefined], ['4 eggs', undefined, undefined, undefined]]);
});

test('a staple is the whole name, however many or however it was prepared', () => {
  const staples = [{ name: 'Salt' }, { name: 'olive oil' }, { name: 'butter' }, { name: 'egg' }];
  const known = (name: string) => isStaple({ name, quantity: 1 }, staples);
  for (const name of ['salt', 'Olive Oil', 'eggs', 'butter (softened)']) assert.equal(known(name), true, name);
  for (const name of ['peanut butter', 'sea salt flakes', 'oil']) assert.equal(known(name), false, name);
  // A line nobody read still carries its amount.
  for (const name of ['1 tsp salt', '2 ½ tablespoons olive oil, divided', '2 eggs']) assert.equal(isStaple({ name }, staples), true, name);
});

test('a staple of salt covers table, kosher and sea salt, but not garlic salt', () => {
  const staples = [{ name: 'salt' }];
  // As a read recipe holds the name, and as a line nobody read says it.
  for (const name of ['table salt', 'kosher salt', 'sea salt', 'salt']) {
    assert.equal(isStaple({ name, quantity: 1 }, staples), true, name);
    assert.equal(isStaple({ name: `1 tsp ${name}` }, staples), true, `1 tsp ${name}`);
  }
  assert.equal(isStaple({ name: 'garlic salt', quantity: 1 }, staples), false);
  assert.equal(isStaple({ name: '1 tsp garlic salt' }, staples), false);
  assert.equal(isStaple({ name: 'peanut butter', quantity: 1 }, [{ name: 'butter' }]), false);
});
