import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clippedLink, importBody, MAX_REQUEST_BYTES } from './web-clipper.ts';

test('only a web page address after #clip= is taken as sent by the button', () => {
  assert.equal(clippedLink(`#clip=${encodeURIComponent('https://food.example/stew?a=1#top')}`), 'https://food.example/stew?a=1#top');
  for (const hash of ['', '#top', '#clip=', '#clip=%', '#clip=javascript%3Aalert(1)', '#clip=file%3A%2F%2F%2Fetc']) assert.equal(clippedLink(hash), null, hash);
});

test('a page too big to send leaves the link to be read instead', () => {
  const url = 'https://food.example/stew';
  assert.deepEqual(JSON.parse(importBody(url, { url, html: '<h1>Stew</h1>' })), { url, html: '<h1>Stew</h1>' });
  assert.deepEqual(JSON.parse(importBody(url, { url, html: 'x'.repeat(MAX_REQUEST_BYTES) })), { url });
  assert.deepEqual(JSON.parse(importBody(url)), { url });
});
