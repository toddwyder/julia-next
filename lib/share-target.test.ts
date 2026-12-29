import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseRecipeEvent } from './recipe-events.ts';
import { SHARE_PARAMS, shareEvent, sharedFrom } from './share-target.ts';

const share = (sent: Record<string, string>) => sharedFrom(`?${new URLSearchParams(sent)}`);

test('the link is found wherever the sharing app put it', () => {
  assert.deepEqual(share({ 'shared-text': 'https://food.example/stew?a=1&b=2' }), { link: 'https://food.example/stew?a=1&b=2' });
  assert.deepEqual(share({ 'shared-title': 'Stew', 'shared-text': 'Look: https://food.example/stew.' }), { link: 'https://food.example/stew' });
  assert.deepEqual(share({ 'shared-url': 'https://food.example/a', 'shared-text': 'https://food.example/b' }), { link: 'https://food.example/a' });
  assert.deepEqual(share({ 'shared-title': 'https://food.example/stew' }), { link: 'https://food.example/stew' });
});

test('a field that is only a link is kept as written, punctuation and all', () => {
  for (const link of ['https://food.example/stew?version=v1!', "https://food.example/wiki/Stew_'", 'https://food.example/what?']) {
    assert.deepEqual(share({ 'shared-text': link }), { link: new URL(link).href }, link);
  }
});

test('a share with no web link says so, and another visit to Import is not a share', () => {
  assert.deepEqual(share({ 'shared-text': 'javascript:alert(1) and some words' }), { link: null });
  assert.deepEqual(share({ 'shared-text': 'https://' }), { link: null });
  assert.equal(sharedFrom(''), null);
  assert.equal(share({ url: 'https://food.example/stew' }), null);
});

test('the manifest asks for the share under the names Julia reads', () => {
  const { share_target } = JSON.parse(readFileSync(new URL('../app/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.deepEqual(share_target, { action: '/recipes/import', method: 'GET', enctype: 'application/x-www-form-urlencoded', params: SHARE_PARAMS });
});

test('only a fault of Julia’s own is a failure, and every report is one the server takes', () => {
  const ended = ['review', 'already-kept', 'no-link', 'no-recipe', 'blocked', 'offline', 'failed', 'request-failed'].map(shareEvent);
  assert.deepEqual(ended.map(event => `${event.outcome} ${event.code}`), [
    'ok review', 'ok already-kept', 'turned-away no-link', 'turned-away no-recipe', 'turned-away blocked', 'turned-away offline', 'failed failed', 'failed request-failed',
  ]);
  for (const event of ended) assert.deepEqual(parseRecipeEvent(event), event);
});
