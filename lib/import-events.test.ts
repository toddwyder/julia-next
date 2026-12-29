import { test } from 'node:test';
import assert from 'node:assert/strict';

import { problemFor } from './import-events.ts';

test('a site that stays unreadable is named in the message', () => {
  const link = 'https://www.seriouseats.com/new-york-style-pizza-sauce-recipe';
  assert.equal(problemFor('blocked', undefined, link).text, 'seriouseats.com blocks links.');
  assert.match(problemFor('blocked', 'no-page', link).text, /seriouseats\.com blocks links/);
  assert.equal(problemFor('unreachable', undefined, link).text.startsWith('Julia could not reach seriouseats.com.'), true);
  assert.equal(problemFor('timeout', undefined, link).text.startsWith('seriouseats.com took too long'), true);
});

test('a refused link says where the Send to Julia button is and what to do with it', () => {
  const problem = problemFor('blocked', undefined, 'https://www.seriouseats.com/new-york-style-pizza-sauce-recipe');
  const words = `${problem.text} ${problem.how}`;
  assert.match(words, /seriouseats\.com blocks links/);
  assert.match(words, /Settings, under Browser button/);
  assert.match(words, /open the recipe page.*press (the )?Send to Julia/i);
});

test('with no link to name, the message still reads', () => {
  assert.equal(problemFor('blocked').text, 'This site blocks links.');
  assert.match(problemFor('empty', undefined, '').text, /^Paste a link/);
});
