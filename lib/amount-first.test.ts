import assert from 'node:assert/strict';
import test from 'node:test';

import { amountFirst } from './amount-first.ts';

test('a name followed by a measured amount is said amount first, in the same words', () => {
  for (const [kept, shown] of [
    ['flour 1/2 cup', '1/2 cup flour'],
    ['Flour: 2 cups', '2 cups Flour'],
    ['brown sugar - 1 1/2 cups, packed', '1 1/2 cups brown sugar, packed'],
    ['butter ½ cup', '½ cup butter'],
    ['cream of tartar 1 tsp', '1 tsp cream of tartar'],
    ['milk 2-3 tbsp', '2-3 tbsp milk'],
  ]) assert.equal(amountFirst(kept), shown, kept);
});

test('any other line stays as typed', () => {
  for (const kept of ['1/2 cup flour', 'flour plus 2 tbsp', 'flour, about 2 cups', 'Juice of 1 lemon', 'flour (1/2 cup)', 'butter 1 cup plus 2 tbsp',
    'eggs 2', 'salt, to taste', 'For 2 cups', 'Makes 2 cups', 'two 9 inch pans', '1 (14 oz) can tomatoes', 'For the dough:', '']) assert.equal(amountFirst(kept), kept, kept);
});
