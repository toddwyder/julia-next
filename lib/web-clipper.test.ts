import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseRecipeEvent } from './recipe-events.ts';
import { askForPage, clipEvent, clippedFrom, importBody, MAX_REQUEST_BYTES } from './web-clipper.ts';

test('only a web page address is taken as sent by the button', () => {
  const sent = `#clip=${encodeURIComponent('https://food.example/stew?a=1+2#top')}&key=abc`;
  assert.deepEqual(clippedFrom(sent), { link: 'https://food.example/stew?a=1+2#top', key: 'abc' });
  assert.deepEqual(clippedFrom(`#clip=${encodeURIComponent('https://food.example/stew')}&sent=abc`), { link: 'https://food.example/stew', sent: 'abc' });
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

test('the extension hands over a page from this window alone, and its silence is told', t => {
  const posted: unknown[] = [];
  const tab = Object.assign(new EventTarget(), { location: { origin: 'https://julia.example' }, postMessage: (...sent: unknown[]) => posted.push(sent) });
  Object.assign(globalThis, { window: tab });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const got: unknown[] = [];
  const take = (sent?: unknown) => { got.push(sent); };
  const link = 'https://food.example/stew';
  const say = (source: unknown, origin: string, data: unknown) => tab.dispatchEvent(Object.assign(new Event('message'), { source, origin, data }));
  const page = { url: 'https://other.example', html: '<h1>Stew</h1>', jsonLd: [{ name: 'Stew' }] };

  askForPage({ link, sent: 'one' }, take);
  assert.deepEqual(posted, [['julia-ready', 'https://julia.example']]);
  say({}, 'https://food.example', { key: 'one', page });
  say({}, 'https://julia.example', { key: 'one', page });
  say(tab, 'https://julia.example', { key: 'two', page });
  assert.deepEqual(got, []);
  say(tab, 'https://julia.example', { key: 'one', page });
  assert.deepEqual(got, [{ ...page, url: link }]);

  askForPage({ link, sent: 'two' }, take);
  say(tab, 'https://julia.example', { key: 'two', page: null });
  askForPage({ link, sent: 'three' }, take);
  t.mock.timers.tick(5000);
  assert.deepEqual(got.slice(1), [undefined, undefined]);
});

test('a page too big to send leaves the link to be read instead', () => {
  const url = 'https://food.example/stew';
  assert.deepEqual(JSON.parse(importBody(url, { url, html: '<h1>Stew</h1>' })), { url, html: '<h1>Stew</h1>' });
  assert.deepEqual(JSON.parse(importBody(url, { url, html: 'x'.repeat(MAX_REQUEST_BYTES) })), { url });
  assert.deepEqual(JSON.parse(importBody(url)), { url });
});

test('every way a press can end is an event the server takes, and only Julia’s own fault is a failure', () => {
  const ends = ['review', 'already-kept', 'other-button', 'no-recipe', 'blocked', 'unreachable', 'timeout', 'not-found', 'not-a-page', 'bad-address', 'too-big', 'nothing-sent', 'failed'];
  for (const end of ends) assert.deepEqual(parseRecipeEvent(clipEvent(end)), clipEvent(end), end);
  assert.deepEqual(ends.filter(end => clipEvent(end).outcome === 'failed'), ['failed']);
  assert.equal(clipEvent('review', { url: 'https://food.example/stew', html: '<h1>Stew</h1>' }).code, 'page-received');
  assert.equal(clipEvent('review').code, 'page-not-received');
});
