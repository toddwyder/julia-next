import { test } from 'node:test';
import assert from 'node:assert/strict';

import { enteredYield, isGuess, servingsBox } from './servings.ts';

test('a number with "about" or the like before it is a guess, and a stated one is not', () => {
  for (const words of ['about 4 servings', 'About 24 bars', 'Serves about 4', 'approx. 6', 'approximately 6', 'around 8', 'roughly 8', '~8', 'about a dozen', 'Makes about 2 dozen cookies']) assert.ok(isGuess(words), words);
  for (const words of ['4', '4 servings', '4 to 6 servings', '8 servings, about 1 cup each', 'one 9-inch pie', '', null]) assert.ok(!isGuess(words), String(words));
});

test('the box holds the first number of the words, or nothing where they give none', () => {
  assert.deepEqual(['about 4 servings', 'about 24 bars', '4 to 6 servings', 'Makes 2 dozen cookies', '1½ loaves', '1,000 cookies', 'one 9-inch pie', null].map(servingsBox),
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
    ['one 9-inch pie', '8', '8'],
    ['4', ' 1,5 ', '1.5'],
  ];
  for (const [words, typed, want] of cases) assert.equal(enteredYield(words, typed), want, `${words} → ${typed}`);
});

test('an emptied box takes the servings away, and what is no number of servings is refused', () => {
  assert.equal(enteredYield('about 24 bars', '  '), null);
  for (const typed of ['0', '0.4', '1001', 'six', '4 servings', '-4', '1/2']) assert.equal(enteredYield('4', typed), undefined, typed);
});
