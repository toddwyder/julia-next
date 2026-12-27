import { test } from 'node:test';
import assert from 'node:assert/strict';

import { capturedAt, createPacing, listedCopy, requestsFor } from './other-sources.ts';

// Every address, listing and time here is made up.
const PAGE = 'https://kitchen.example/recipes/lantern-bean-stew';
const sent = (address: string) => {
  const requests = requestsFor(new URL(address));
  return requests && decodeURIComponent(`${requests.address} ${requests.reader} ${requests.listing}`);
};

test('nobody else is told a link\'s sign-in, share token or fragment', () => {
  const said = sent('https://ada:hunter2@kitchen.example/recipes/lantern-bean-stew?share=SECRET-TOKEN&utm_source=x#SECRET-PART');
  assert.ok(said?.includes(PAGE));
  assert.doesNotMatch(said!, /ada|hunter2|SECRET|share=|utm_|\?share/);
});

test('a page that only its query names is not asked about anywhere else', () => {
  for (const address of [
    'https://kitchen.example/?p=123', 'https://kitchen.example/recipe.php?id=123', 'https://kitchen.example/view-recipe?recipe=123',
    'https://kitchen.example/recipes/show?token=SECRET', 'https://kitchen.example/12345?k=SECRET',
  ]) assert.equal(requestsFor(new URL(address)), null, address);
  assert.equal(requestsFor(new URL('https://kitchen.example/12345?utm_medium=x'))?.address, 'https://kitchen.example/12345');
  assert.equal(requestsFor(new URL('https://kitchen.example/recipes/10813/bean-stew/?id=9'))?.address, 'https://kitchen.example/recipes/10813/bean-stew/');
});

test('a host on the skip list is not asked about anywhere else, subdomains included', () => {
  const skip = ['kitchen.example'];
  for (const address of [PAGE, 'https://www.kitchen.example/a-b', 'https://cooking.kitchen.example/a-b']) assert.equal(requestsFor(new URL(address), skip), null, address);
  assert.ok(requestsFor(new URL('https://otherkitchen.example/a-b'), skip));
});

const listing = (original: string) => JSON.stringify({ archived_snapshots: { closest: { timestamp: '20260312090000', url: `http://web.archive.org/web/20260312090000/${original}` } } });

test('a saved copy is taken only when the archive says it is of the same page', () => {
  const copy = `https://web.archive.org/web/20260312090000id_/${PAGE}`;
  for (const same of [PAGE, 'http://www.kitchen.example:80/recipes/lantern-bean-stew/', `${PAGE}?utm_source=feed`]) {
    assert.equal(listedCopy(listing(same), PAGE), copy, same);
  }
  for (const other of ['https://kitchen.example/recipes/plum-tart', 'https://elsewhere.example/recipes/lantern-bean-stew', `${PAGE}?variant=2`]) {
    assert.equal(listedCopy(listing(other), PAGE), null, other);
  }
  for (const broken of ['', '{}', '{"archived_snapshots":{}}', 'not json']) assert.equal(listedCopy(broken, PAGE), null, broken);
});

test('a saved copy that redirects to a different page is refused', () => {
  const replay = (original: string) => new URL(`https://web.archive.org/web/20260101000000id_/${original}`);
  assert.equal(capturedAt(replay(PAGE), PAGE), '20260101000000');
  assert.equal(capturedAt(new URL(`http://web.archive.org/web/20260101000000/${PAGE}`), PAGE), '20260101000000');
  assert.equal(capturedAt(replay('https://www.kitchen.example/recipes/lantern-bean-stew/'), PAGE), '20260101000000');
  assert.equal(capturedAt(replay('https://kitchen.example/recipes/plum-tart'), PAGE), null);
  assert.equal(capturedAt(new URL('https://kitchen.example/recipes/plum-tart'), PAGE), null);
  assert.equal(capturedAt(new URL(`https://elsewhere.example/web/20260101000000id_/${PAGE}`), PAGE), null);
});

const clock = () => {
  let now = Date.parse('2026-03-12T09:00:00Z');
  const pacing = createPacing(() => now);
  return { pacing, pass: (seconds: number) => { now += seconds * 1000; }, now: () => now };
};

test('a source that says to slow down is left alone for as long as it says', () => {
  const { pacing, pass, now } = clock();
  pacing.answered('archive', 429, '120');
  assert.equal(pacing.take('archive'), false);
  assert.equal(pacing.take('reader'), true);
  pass(119);
  assert.equal(pacing.take('archive'), false);
  pass(2);
  assert.equal(pacing.take('archive'), true);
  pacing.answered('archive', 503, new Date(now() + 300_000).toUTCString());
  pass(299);
  assert.equal(pacing.take('archive'), false);
  pass(2);
  assert.equal(pacing.take('archive'), true);
});

test('a 429 without a time cools for a minute, and other answers cool nothing', () => {
  const { pacing, pass } = clock();
  for (const status of [200, 403, 404, 500, 503]) pacing.answered('reader', status);
  assert.equal(pacing.take('reader'), true);
  pacing.answered('reader', 429);
  pass(59);
  assert.equal(pacing.take('reader'), false);
  pass(2);
  assert.equal(pacing.take('reader'), true);
});

test('the reader is asked well under 20 times a minute', () => {
  const { pacing, pass } = clock();
  const taken = () => Array.from({ length: 30 }, () => pacing.take('reader')).filter(Boolean).length;
  assert.equal(taken(), 15);
  pass(30);
  assert.equal(taken(), 0);
  pass(31);
  assert.equal(taken(), 15);
});
