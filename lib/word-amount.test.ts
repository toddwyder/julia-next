import assert from 'node:assert/strict';
import test from 'node:test';

import type { Reading } from './recipe-reading/shape.js';
import { scaledReading } from './scaled-recipe.ts';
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
  // Most rows of a reading have no notes at all.
  for (const notes of [null, undefined]) assert.equal(wordAmount('flour', notes), null, String(notes));
});

test('a couple of takes the plural, and stray spaces or a later "to" change nothing', () => {
  assert.equal(said('lemon', 'a couple of'), 'a couple of lemons');
  assert.equal(said('salt', ' a pinch '), 'a pinch of salt');
  assert.equal(said('nutmeg', 'a pinch'), 'a pinch of nutmeg');
  assert.equal(said('salt', 'a pinch, or to taste'), 'a pinch of salt, or to taste');
});

test('a word amount noted without "a" is said "a pinch of"', () => {
  assert.equal(said('red pepper flakes', 'pinch, optional'), 'a pinch of red pepper flakes, optional');
  assert.equal(said('salt', 'Pinch of'), 'a pinch of salt');
  assert.equal(said('banana chips', 'handful, dried'), 'a handful of banana chips, dried');
  assert.equal(said('cayenne', 'smidgen'), 'a smidgen of cayenne');
  assert.equal(said('hot sauce', 'dash'), 'a dash of hot sauce');
  assert.equal(said('salt', 'pinches'), 'pinches of salt');
});

// The line Well Plated's roasted broccoli writes, and the row the AI reading stored for it.
test('the real pinch line reads amount first', () => {
  const line = 'Pinch red pepper flakes (optional)';
  const reading: Reading = { version: 1, steps: [], ingredients: [{ id: 'f', line: 0, quantity: null, unit: null, name: 'red pepper flakes', notes: 'pinch, optional' }] };
  for (const factor of [1, 2]) for (const system of ['written', 'metric', 'imperial'] as const) {
    const [row] = scaledReading(reading, factor, system, line).ingredients;
    assert.equal(said(row.name, row.notes!), 'a pinch of red pepper flakes, optional');
  }
});

// Invented lines: the reading puts the amount after another word of the note.
test('a word amount later in the note is said as one phrase', () => {
  assert.equal(said('nutmeg', 'optional, pinch, to taste'), 'a pinch of nutmeg, optional, to taste');
  assert.equal(said('cayenne pepper', 'ground, a pinch'), 'a pinch of cayenne pepper, ground');
  assert.equal(said('vinegar', 'optional, dash to taste'), 'a dash of vinegar, optional, to taste');
  assert.equal(said('sage', 'dried; a little'), 'a little sage, dried');
  assert.equal(said('sage', 'dried; A little'), 'a little sage, dried');
  assert.equal(said('mint', 'optional, A bit'), 'a bit of mint, optional');
});

test('a size before the word amount goes with it', () => {
  assert.equal(said('salt', 'big pinch, flaky'), 'a big pinch of salt, flaky');
  assert.equal(said('honey', 'generous drizzle'), 'a generous drizzle of honey');
  assert.equal(said('saffron', 'small pinch, threads'), 'a small pinch of saffron, threads');
  assert.equal(said('berry', 'a good handful'), 'a good handful of berries');
  assert.equal(said('spinach', 'a good handful'), 'a good handful of spinach');
});

test('a word amount that is part of something else stays in the note', () => {
  for (const notes of ['or a squeeze of lemon', 'plus a pinch for dusting', 'chopped, a few for the top', '2-inch knob, grated', 'sliced (a drizzle, to serve)']) assert.equal(wordAmount('lime', notes), null, notes);
});
