// What a person reads when an import ends without a recipe, and what is recorded. Everything here
// is data and nothing is asked: the repo allows no test to stand in for an outside service.
import assert from 'node:assert/strict';
import test from 'node:test';

import { importEvent, importLog, problemFor } from './import-events.ts';
import { parseRecipeEvent } from './recipe-events.ts';

test('a site that blocks Julia: the screen says so and names the bookmark button', () => {
  const problem = problemFor('blocked');
  assert.equal(problem.text, 'This site blocks links.');
  assert.equal(problem.how, 'Open the recipe in Chrome and press the Send to Julia bookmark button.');
  // The link is still set aside, so pasted text is filed under it.
  assert.ok(problem.paste);
  assert.deepEqual(importLog({ status: 'blocked', tried: 'archive=no-copy' }, 12), { outcome: 'blocked', tried: 'archive=no-copy', ms: 12 });
});

test('after a press of the button the screen says what went wrong, not to press it', () => {
  const lost = problemFor('blocked', 'no-page');
  assert.match(lost.text, /did not come across from your browser/);
  assert.doesNotMatch(lost.how, /press the Send to Julia bookmark button/);
  assert.match(problemFor('no-recipe', 'page').text, /got the page from your browser/);
});

test('every way a pasted link can end is a report the server takes', () => {
  for (const ended of ['offline', 'failed', 'blocked', 'not-found', 'timeout', 'unreachable', 'bad-address', 'not-a-page', 'no-recipe', 'too-big']) {
    const event = importEvent(ended);
    assert.deepEqual(parseRecipeEvent(event), event);
    assert.equal(event.outcome, ended === 'failed' ? 'failed' : 'turned-away');
  }
});
