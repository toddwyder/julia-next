import { test } from 'node:test';
import assert from 'node:assert/strict';

import { enteredYield, isGuess, madeSaid, servingsBox } from './servings.ts';

test('a number with "about" or the like before it is a guess, and a stated one is not', () => {
  for (const words of ['about 4 servings', 'About 24 bars', 'Serves about 4', 'approx. 6', 'approximately 6', 'around 8', 'roughly 8', '~8', 'about a dozen', 'Makes about 2 dozen cookies']) assert.ok(isGuess(words), words);
  for (const words of ['4', '4 servings', '4 to 6 servings', '8 servings, about 1 cup each', 'one 9-inch pie', '', null]) assert.ok(!isGuess(words), String(words));
});

test('the box holds the first number of the words, or nothing where they give none', () => {
  assert.deepEqual(['about 4 servings', 'about 24 bars', '4 to 6 servings', 'Makes 2 dozen cookies', '1½ loaves', '1,000 cookies', 'a 9-inch pie', null].map(servingsBox),
    ['4', '24', '4', '24', '1.5', '1000', '', '']);
});

test('an entered number replaces the number and its "about", and keeps the other words', () => {
  const cases: [string | null, string, string][] = [
    ['about 4 servings', '6', '6 servings'],
    ['about 24 bars', '20', '20 bars'],
    ['about 15 dates', '12', '12 dates'],
    ['About 12 crostini', '16', '16 crostini'],
    ['Serves about 4', '6', 'Serves 6'],
    ['Makes about 2 dozen cookies', '30', 'Makes 30 cookies'],
    ['about half a dozen', '8', '8'],
    ['4 to 6 servings', '5', '5 servings'],
    ['4-6', '5', '5'],
    ['1 1/2 loaves', '2', '2 loaves'],
    ['4 servings (about 1 cup each)', '6', '6 servings (about 1 cup each)'],
    [null, '4', '4'],
    ['a 9-inch pie', '8', '8'],
    // "one" is a number, as "1" is.
    ['one 9-inch pie', '2', '2 9-inch pie'],
    ['4', ' 1,5 ', '1.5'],
  ];
  for (const [words, typed, want] of cases) assert.equal(enteredYield(words, typed), want, `${words} → ${typed}`);
});

test('an emptied box takes the servings away, and what is no number of servings is refused', () => {
  assert.equal(enteredYield('about 24 bars', '  '), null);
  for (const typed of ['0', '0.4', '1001', 'six', '4 servings', '-4', '1/2']) assert.equal(enteredYield('4', typed), undefined, typed);
});

test('a number said in words is guessed, boxed and replaced as a digit is', () => {
  assert.ok(isGuess('Serves about four') && isGuess('about twenty-four bars'));
  assert.ok(!isGuess('Serves four, about 1 cup each'));
  assert.deepEqual(['Serves four', 'Serves six to eight', 'Fills three ½-litre bottles'].map(servingsBox), ['4', '6', '3']);
  const cases: [string, string, string][] = [
    ['Serves four', '5', 'Serves 5'],
    ['Serves six to eight', '10', 'Serves 10'],
    ['Serves about four hungry walkers', '6', 'Serves 6 hungry walkers'],
    ['Serves five at lunch, 7 at supper', '4', 'Serves 4 at lunch, 7 at supper'],
    ['Makes four dozen cookies', '30', 'Makes 30 cookies'],
  ];
  for (const [words, typed, want] of cases) assert.equal(enteredYield(words, typed), want, `${words} → ${typed}`);
});

test('what is made is said at another size for a number in words as for a digit', () => {
  assert.deepEqual([1, 2].map(factor => madeSaid('Makes four cups', factor)), ['Makes 4 cups', 'Makes 8 cups']);
  assert.equal(madeSaid('Makes one loaf', 2), 'Makes 2 loaves');
  assert.equal(madeSaid('Serves four', 2), null);
});

test('a whole phrase in words is replaced, and said at another size as its number is', () => {
  const cases: [string, string, string][] = [
    ['Makes four to six dozen cookies', '5', 'Makes 5 cookies'],
    ['Makes two to three dozen cookies', '5', 'Makes 5 cookies'],
    ['Servings: four, about 1 cup each', '5', 'Servings: 5, about 1 cup each'],
    ['A two-layer cake, serves eight', '5', 'A two-layer cake, serves 5'],
    ['One-pot meal, serves four', '5', 'One-pot meal, serves 5'],
    ['Makes one and a half loaves', '5', 'Makes 5 loaves'],
    ['Makes two and a half cups of sauce', '5', 'Makes 5 cups of sauce'],
    ['Makes all-in-one supper', '5', '5'],
  ];
  for (const [words, typed, want] of cases) assert.equal(enteredYield(words, typed), want, `${words} → ${typed}`);
  assert.equal(madeSaid('Makes one and a half loaves', 2), 'Makes 3 loaves');
  assert.equal(madeSaid('Makes two and a half cups of sauce', 2), 'Makes 5 cups of sauce');
  assert.equal(madeSaid('Makes four cups of five-spice mix', 2), 'Makes 8 cups of five-spice mix');
  assert.deepEqual(['Makes two dozen cookies', 'Makes four to six dozen cookies'].map(words => madeSaid(words, 2)), [null, null]);
});
