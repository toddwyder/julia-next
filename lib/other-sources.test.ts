import { test } from 'node:test';
import assert from 'node:assert/strict';

import { capturedAt, createPacing, listedCopy, requestsFor } from './other-sources.ts';

// Every address, listing and time here is made up.
const PAGE = 'https://kitchen.example/recipes/lantern-bean-stew';
const sent = (address: string) => {
  const requests = requestsFor(address);
  return requests && decodeURIComponent(`${requests.address} ${requests.listing}`);
};
const refused = (addresses: string[]) => {
  for (const address of addresses) assert.equal(requestsFor(address), null, address);
};

test('nobody else is told a link\'s tracking marks or fragment', () => {
  const said = sent(`${PAGE}?utm_source=SECRET1&utm_medium=2&utm_campaign=3&utm_content=4&utm_term=5&fbclid=SECRET2&gclid=SECRET3&mc_cid=6&mc_eid=7#SECRET-PART`);
  assert.ok(said?.includes(PAGE));
  assert.doesNotMatch(said!, /SECRET|utm_|clid|mc_/);
  assert.ok(sent(`${PAGE}?`));
});

test('only an https link with no sign-in is asked about', () => {
  refused(['http://kitchen.example/recipes/lantern-bean-stew', 'https://ada:hunter2@kitchen.example/recipes/lantern-bean-stew', 'https://ada@kitchen.example/a-b', 'https:\\\\kitchen.example\\share\\abc', 'not a link']);
});

test('any query key but the listed tracking ones, or a doubled or empty one, means nobody is asked', () => {
  refused([
    'share=SECRET', 'variant=2', 'print', 'utm_token=SECRET', 'utm_=1', 'UTM_SOURCE=x', 'utm%5Fsource=x', 'ref=x', 'gclsrc=x',
    'utm_source=a&utm_source=b', '=x', 'utm_source=x&', 'utm_source=x&&fbclid=y', 'id=9&utm_source=x',
  ].map(query => `${PAGE}?${query}`));
  refused(['https://kitchen.example/?p=123']);
  // The pasted link and the page it led to are both held to it.
  assert.equal(requestsFor(`${PAGE}?id=9`, new URL(PAGE)), null);
  assert.equal(requestsFor(PAGE, new URL(`${PAGE}?id=9`)), null);
});

test('a path with anything but plain characters is asked about nowhere', () => {
  refused([
    'share%2FAbC123dEf456GhI789', 'recipes%2Fshare%2Fabc', '%73hare/abc', '%2573hare/abc', 'recipes/bean%20stew', 'recipes/cr%C3%A8me-br%C3%BBl%C3%A9e',
    'recipes/crème-brûlée', 'recipes/bean stew', 'recipes/bean+stew', 'recipes/bean;id=9', 'recipes/a:b', 'recipes\\share\\abc',
    './share/abc', 'recipes/../lantern-bean-stew', 'recipes/./lantern-bean-stew', '%2e%2e/share/abc', 'recipes/sh\tare/abc',
  ].map(path => `https://kitchen.example/${path}`));
});

test('a path that may hold someone\'s way in is asked about nowhere', () => {
  refused([
    'r/AbC123dEf456GhI789', 'recipes/qzkvjxwpltrmnbvc', 'recipes/a1b2c3d4e5f6a7b8', 'view/Xk9_fQ2-mZ7pLw4T',
    'recipes/1401d418-ac0b-4b50-ad09-c6f1243fb992', 'recipes/bean-stew-9f8a7b6c5d4e3f2a', `recipes/${'bean-'.repeat(16)}stew`,
    'share', 'recipes/share', 'share/abc', 'SHARE/abc', 'Share/abc', 's/abc', 'invite/abc', 'private/bean-stew', 'shared/bean-stew', 't/abc', 'u/ada/lantern-bean-stew',
    'token/abc', 'auth/abc', 'key/abc', 'recipes/Session/abc',
  ].map(path => `https://kitchen.example/${path}`));
});

test('an ordinary readable address is still asked about', () => {
  for (const path of [
    'recipes/some-recipe-name/', 'the-food-lab-best-chocolate-chip-cookie-recipe/', 'recipe/10813/best-chocolate-chip-cookies/',
    'recipes/13722-marcella-hazan-s-tomato-sauce-with-onion-and-butter', 'recipes/easy_chocolate_cake_31070',
    '2014/03/29/30-minute-chicken-parmesan', 'recipes/banana-bread-recipe-8649165', 'recipes/perfect_guacamole', 'ricette/Spaghetti-alla-Carbonara.html', 'recipes/keys-lime-pie', 'recipes/~ada/stew',
  ]) assert.ok(requestsFor(`https://www.kitchen.example/${path}`), path);
});

test('a long number is taken for an access code, wherever it sits in the path', () => {
  refused(['recipes/8427365105', 'recipes/8427365', '8427365105/lantern-bean-stew', 'recipes/8427365105.html', 'recipes/8427-365-105', 'recipes/id8427365105', 'rezepte/745721177147257/Lasagne.html']
    .map(path => `https://kitchen.example/${path}`));
  for (const path of ['recipe/236000/lantern-bean-stew', '2026/lantern-bean-stew']) assert.ok(requestsFor(`https://kitchen.example/${path}`), path);
});

test('the one site known to number its recipes at length is still asked about, for those pages only', () => {
  assert.ok(requestsFor('https://www.chefkoch.de/rezepte/745721177147257/Lasagne.html'));
  refused(['https://www.chefkoch.de/konto/745721177147257/Lasagne.html', 'https://www.chefkoch.de/rezepte/745721177147257/8427365105', 'https://chefkoch.example/rezepte/745721177147257/Lasagne.html']);
});

test('a subdomain that could be a code means nobody is asked', () => {
  refused(['8427365105', 'x8427365105', '84273651.www', 'ada-lovelace', 'qzkvjxwpltr', 'www2'].map(label => `https://${label}.kitchen.example/lantern-bean-stew`));
  refused(['https://8427365105.kitchen.co.uk/lantern-bean-stew', 'https://93.184.216.34/lantern-bean-stew']);
  for (const host of ['kitchen.example', 'www.kitchen.example', 'cooking.kitchen.example', 'www.de.kitchen.example', 'lantern-kitchen.co.uk', 'www.bestrecipes.com.au']) {
    assert.ok(requestsFor(`https://${host}/lantern-bean-stew`), host);
  }
});

test('a host on the skip list is not asked about anywhere else, subdomains included', () => {
  const skip = ['kitchen.example'];
  for (const address of [PAGE, 'https://www.kitchen.example/a-b', 'https://cooking.kitchen.example/a-b']) assert.equal(requestsFor(address, undefined, skip), null, address);
  assert.ok(requestsFor('https://otherkitchen.example/a-b', undefined, skip));
});

const listing = (original: string) => JSON.stringify({ archived_snapshots: { closest: { timestamp: '20260312090000', url: `http://web.archive.org/web/20260312090000/${original}` } } });

test('a saved copy is taken only when the archive says it is of the same page', () => {
  const copy = `https://web.archive.org/web/20260312090000id_/${PAGE}`;
  for (const same of [PAGE, 'http://www.kitchen.example:80/recipes/lantern-bean-stew/', `${PAGE}?utm_source=feed`]) {
    assert.deepEqual(listedCopy(listing(same), PAGE), { copy }, same);
  }
  for (const other of ['https://kitchen.example/recipes/plum-tart', 'https://elsewhere.example/recipes/lantern-bean-stew', `${PAGE}?variant=2`]) {
    assert.deepEqual(listedCopy(listing(other), PAGE), { none: 'index-other-page' }, other);
  }
  for (const broken of ['', '{}', 'not json']) assert.deepEqual(listedCopy(broken, PAGE), { none: 'index-garbled' }, broken);
  assert.deepEqual(listedCopy('{"archived_snapshots":{}}', PAGE), { none: 'no-copy' });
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

test('an archive that says to slow down is left alone for as long as it says', () => {
  const { pacing, pass, now } = clock();
  pacing.answered(429, '120');
  assert.equal(pacing.take(), false);
  pass(119);
  assert.equal(pacing.take(), false);
  pass(2);
  assert.equal(pacing.take(), true);
  pacing.answered(503, new Date(now() + 300_000).toUTCString());
  pass(299);
  assert.equal(pacing.take(), false);
  pass(2);
  assert.equal(pacing.take(), true);
});

test('a later, shorter wait does not cut an earlier one short', () => {
  const { pacing, pass } = clock();
  pacing.answered(429, '600');
  pass(10);
  pacing.answered(429, '5');
  pacing.answered(429);
  pass(580);
  assert.equal(pacing.take(), false);
  pass(11);
  assert.equal(pacing.take(), true);
});

test('a 429 without a time cools for a minute, and other answers cool nothing', () => {
  const { pacing, pass } = clock();
  for (const status of [200, 403, 404, 500, 503]) pacing.answered(status);
  assert.equal(pacing.take(), true);
  pacing.answered(429);
  pass(59);
  assert.equal(pacing.take(), false);
  pass(2);
  assert.equal(pacing.take(), true);
});

test('the archive is asked no more than 30 times a minute', () => {
  const { pacing, pass } = clock();
  const taken = () => Array.from({ length: 40 }, () => pacing.take()).filter(Boolean).length;
  assert.equal(taken(), 30);
  pass(30);
  assert.equal(taken(), 0);
  pass(31);
  assert.equal(taken(), 30);
});
