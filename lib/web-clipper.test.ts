import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseRecipeEvent } from './recipe-events.ts';
import { askForPage, clipEvent, clippedFrom, importBody, MAX_REQUEST_BYTES } from './web-clipper.ts';

test('only a web page address is taken as sent by the button', () => {
  const sent = `#clip=${encodeURIComponent('https://food.example/stew?a=1+2#top')}&key=abc`;
  assert.deepEqual(clippedFrom(sent), { link: 'https://food.example/stew?a=1+2#top', key: 'abc' });
  for (const hash of ['', '#top', '#clip=', '#clip=%', '#clip=javascript%3Aalert(1)', '#clip=file%3A%2F%2F%2Fetc']) assert.equal(clippedFrom(hash), null, hash);
});

test('only the opener, on the site pressed, knowing the key, can hand over a page', t => {
  const posted: unknown[] = [];
  const opener = { postMessage: (...sent: unknown[]) => posted.push(sent) };
  const tab = Object.assign(new EventTarget(), { opener });
  Object.assign(globalThis, { window: tab });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const got: unknown[] = [];
  askForPage({ link: 'https://food.example/stew', key: 'secret' }, page => got.push(page));
  assert.deepEqual(posted, [['julia-ready', 'https://food.example']]);
  const say = (source: unknown, origin: string, data: unknown) => tab.dispatchEvent(Object.assign(new Event('message'), { source, origin, data }));
  say(opener, 'https://other.example', { html: '<h1>Theirs</h1>', key: 'secret' });
  say(opener, 'https://food.example', { html: '<h1>Theirs</h1>' });
  say(opener, 'https://food.example', { html: '<h1>Theirs</h1>', key: 'guess' });
  say({}, 'https://food.example', { html: '<h1>Theirs</h1>', key: 'secret' });
  assert.deepEqual(got, []);
  say(opener, 'https://food.example', { html: '<h1>Stew</h1>', key: 'secret' });
  assert.deepEqual(got, [{ url: 'https://food.example/stew', html: '<h1>Stew</h1>' }]);
});

test('a page too big to send leaves the link to be read instead', () => {
  const url = 'https://food.example/stew';
  assert.deepEqual(JSON.parse(importBody(url, { url, html: '<h1>Stew</h1>' })), { url, html: '<h1>Stew</h1>' });
  assert.deepEqual(JSON.parse(importBody(url, { url, html: 'x'.repeat(MAX_REQUEST_BYTES) })), { url });
  assert.deepEqual(JSON.parse(importBody(url)), { url });
  assert.deepEqual(JSON.parse(importBody(url, { url, html: 'x'.repeat(MAX_REQUEST_BYTES), jsonLd: [{}] })), { url, jsonLd: [{}] });
});

test('every way a press can end is an event the server takes, and only Julia’s own fault is a failure', () => {
  const ends = ['review', 'already-kept', 'other-button', 'no-recipe', 'blocked', 'unreachable', 'timeout', 'not-found', 'not-a-page', 'bad-address', 'too-big', 'failed'];
  for (const end of ends) assert.deepEqual(parseRecipeEvent(clipEvent(end)), clipEvent(end), end);
  assert.deepEqual(ends.filter(end => clipEvent(end).outcome === 'failed'), ['failed']);
  const url = 'https://food.example/stew';
  assert.deepEqual(clipEvent('review', { url, html: '<h1>Stew</h1>', jsonLd: [{}] }), { action: 'clip', outcome: 'ok', code: 'page-received', page: 13, jsonld: 1, found: 'yes' });
  assert.deepEqual(clipEvent('review', { url, jsonLd: [{}] }), { action: 'clip', outcome: 'ok', code: 'page-not-received', page: 0, jsonld: 1, found: 'yes' });
  const lost = clipEvent('blocked', 'nothing');
  assert.deepEqual(lost, { action: 'clip', outcome: 'turned-away', code: 'blocked', page: 0, jsonld: 0, found: 'no' });
  assert.deepEqual(parseRecipeEvent(lost), lost);
});

test('the recipe data in the address arrives though the two tabs cannot talk', t => {
  const link = 'https://food.example/stew';
  const jsonLd = [{ '@type': ['Recipe'], name: 'Stew & “dumplings” #2' }];
  const clip = clippedFrom(`#clip=${encodeURIComponent(link)}&key=abc&recipe=${encodeURIComponent(JSON.stringify(jsonLd))}`);
  assert.deepEqual(clip, { link, key: 'abc', jsonLd });
  // As a site that cuts the tabs apart leaves it: nothing opened Julia.
  Object.assign(globalThis, { window: Object.assign(new EventTarget(), { opener: null }) });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const got: unknown[] = [];
  askForPage(clip!, page => got.push(page));
  t.mock.timers.tick(0);
  assert.deepEqual(got, [{ url: link, jsonLd }]);
  for (const broken of ['&recipe=%', '&recipe=%7B', '&recipe=%5B%5D']) assert.deepEqual(clippedFrom(`#clip=${encodeURIComponent(link)}${broken}`), { link, key: '' }, broken);
});
