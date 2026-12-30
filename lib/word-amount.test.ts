import assert from 'node:assert/strict';
import test from 'node:test';

import { wordAmount } from './word-amount.ts';

const said = (name: string, notes: string) => {
  const found = wordAmount(name, notes);
  return found && `${found.amount} ${found.name}${found.rest}`;
};

test('a word amount in a reading’s notes is said where a cook says it', () => {
  assert.equal(said('flour', 'a little for rolling'), 'a little flour for rolling');
  assert.equal(said('flour', 'A little, for rolling'), 'a little flour for rolling');
  assert.equal(said('salt', 'a pinch'), 'a pinch of salt');
  assert.equal(said('olive oil', 'a drizzle of, to serve'), 'a drizzle of olive oil to serve');
  assert.equal(said('basil leaf', 'a few, torn'), 'a few basil leaves, torn');
});

test('other notes are left where they are', () => {
  for (const notes of ['to taste', 'softened', 'for rolling', 'a 14 oz can', 'somewhat ripe', 'plus a little for rolling']) assert.equal(wordAmount('flour', notes), null, notes);
});
