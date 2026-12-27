import { test } from 'node:test';
import assert from 'node:assert/strict';

import { capturedAt, createPacing, listedCopy, namesPage, requestsFor } from './other-sources.ts';

// Every address, listing and time here is made up.
const PAGE = 'https://kitchen.example/recipes/lantern-bean-stew';
const sent = (address: string) => {
  const requests = requestsFor(new URL(address));
  return requests && decodeURIComponent(`${requests.address} ${requests.reader} ${requests.listing}`);
};

test('nobody else is told a link\'s sign-in, tracking marks or fragment', () => {
  const said = sent('https://ada:hunter2@kitchen.example/recipes/lantern-bean-stew?utm_source=x&fbclid=SECRET1&gclid=SECRET2&ref=SECRET3#SECRET-PART');
  assert.ok(said?.includes(PAGE));
  assert.doesNotMatch(said!, /ada|hunter2|SECRET|utm_|clid|ref=/);
});

test('a link with any other query is asked about nowhere, since the query may choose the recipe', () => {
  for (const address of [
    `${PAGE}?share=SECRET`, `${PAGE}?variant=2`, `${PAGE}?print`, 'https://kitchen.example/?p=123', 'https://kitchen.example/recipes/lantern-bean-stew?id=9&utm_source=x',
  ]) assert.equal(requestsFor(new URL(address)), null, address);
  // The pasted link counts too, when the site sent it on to an address without its query.
  assert.equal(requestsFor(new URL(PAGE), [], new URL(`${PAGE}?id=9`)), null);
});

test('a path that may hold someone\'s share token is asked about nowhere', () => {
  for (const path of [
    'r/AbC123dEf456GhI789', 'recipes/qzkvjxwpltrmnbvc', 'recipes/a1b2c3d4e5f6a7b8', 'view/Xk9_fQ2-mZ7pLw4T',
    'recipes/1401d418-ac0b-4b50-ad09-c6f1243fb992', 'recipes/bean-stew-9f8a7b6c5d4e3f2a',
    'share/abc', 's/abc', 'invite/abc', 'private/bean-stew', 'shared/bean-stew', 't/abc', 'u/ada/lantern-bean-stew', 'Share/abc',
  ]) assert.equal(requestsFor(new URL(`https://kitchen.example/${path}`)), null, path);
});

test('an ordinary readable address is still asked about', () => {
  for (const path of [
    'recipes/lantern-bean-stew', 'the-food-lab-best-chocolate-chip-cookie-recipe/', 'recipe/10813/best-chocolate-chip-cookies/',
    'recipes/13722-marcella-hazan-s-tomato-sauce-with-onion-and-butter', 'rezepte/745721177147257/Lasagne.html', 'recipes/easy_chocolate_cake_31070',
    '2014/03/29/30-minute-chicken-parmesan', 'recipes/perfect_guacamole', 'ricette/Spaghetti-alla-Carbonara.html', 'recipes/cr%C3%A8me-br%C3%BBl%C3%A9e-classique',
  ]) assert.ok(requestsFor(new URL(`https://kitchen.example/${path}`)), path);
});

test('a host on the skip list is not asked about anywhere else, subdomains included', () => {
  const skip = ['kitchen.example'];
  for (const address of [PAGE, 'https://www.kitchen.example/a-b', 'https://cooking.kitchen.example/a-b']) assert.equal(requestsFor(new URL(address), skip), null, address);
  assert.ok(requestsFor(new URL('https://otherkitchen.example/a-b'), skip));
});

const listing = (original: string) => JSON.stringify({ archived_snapshots: { closest: { timestamp: '20260312090000', url: `http://web.archive.org/web/20260312090000/${original}` } } });

test('a page from the reader is believed only when it names itself as the page asked for', () => {
  const canonical = (href: string) => `<head><link href="${href}" rel="canonical"></head>`;
  const og = (url: string) => `<head><meta property="og:url" content="${url}" /></head>`;
  for (const html of [canonical(PAGE), canonical('http://www.kitchen.example/recipes/lantern-bean-stew/'), canonical('/recipes/lantern-bean-stew'), og(PAGE), canonical(`${PAGE}?amp;utm_source=x`)]) {
    assert.equal(namesPage(html, PAGE), true, html);
  }
  for (const html of [
    canonical('https://kitchen.example/recipes/plum-tart'), canonical('https://elsewhere.example/recipes/lantern-bean-stew'), canonical('https://kitchen.example/'),
    og('https://kitchen.example/recipes/plum-tart'), canonical('https://kitchen.example/recipes/plum-tart') + og(PAGE),
    '<head><title>Lantern Bean Stew</title></head>', '', `<a rel="canonical" href="${PAGE}">link</a>`,
  ]) assert.equal(namesPage(html, PAGE), false, html);
});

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

test('a later, shorter wait does not cut an earlier one short', () => {
  const { pacing, pass } = clock();
  pacing.answered('archive', 429, '600');
  pass(10);
  pacing.answered('archive', 429, '5');
  pacing.answered('archive', 429);
  pass(580);
  assert.equal(pacing.take('archive'), false);
  pass(11);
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
