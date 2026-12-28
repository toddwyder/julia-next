// A page the person's own browser already read, sent with its address. It goes
// through the same door as a link, so these ask `importFromRequest`.
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { readBrowserPage } from './browser-page.ts';
import { importDeadline } from './import-deadline.ts';
import { importFromRequest } from './import-request.ts';
import { MAX_REQUEST_BYTES } from './web-clipper.ts';

// A page that would be asked for if the address were ever fetched.
let server: Server;
let asked = 0;
before(async () => {
  server = createServer((_request, response) => { asked += 1; response.end('<title>Kitchen</title>'); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
after(() => { server.closeAllConnections(); server.close(); });
const local = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/soup`;

const fixture = (name: string) => readFileSync(new URL(`./browser-page-fixtures/${name}.html`, import.meta.url), 'utf8');
const URL_ = 'https://kitchen.example/tomato-soup/';

function send(t: TestContext, body: unknown) {
  const fetched = t.mock.method(globalThis, 'fetch', async () => { throw new Error('nothing may be fetched'); });
  const request = new Request('http://julia.example/api/recipe-import', { method: 'POST', body: JSON.stringify(body) });
  const askedBefore = asked;
  return importFromRequest(request, importDeadline(Date.now()), { allowLocalPages: true }).finally(() => {
    assert.equal(fetched.mock.callCount(), 0);
    assert.equal(asked, askedBefore);
  });
}

test('a page the browser read gives the same draft a link would', async t => {
  const result = await send(t, { url: `${URL_}#recipe`, html: fixture('recipe') });
  assert.equal(result.status, 'recipe');
  assert.equal(result.via, 'browser');
  assert.equal(result.draft?.title, 'Weeknight Tomato Soup');
  assert.equal(result.draft?.ingredients, '2 tablespoons olive oil\n1 onion, chopped\n2 cans (14 oz) whole tomatoes\n1 cup vegetable stock');
  assert.equal(result.draft?.steps, 'Warm the oil and soften the onion.\nAdd the tomatoes and stock and simmer for 20 minutes.\nBlend until smooth.');
  assert.equal(result.draft?.totalMinutes, 35);
  assert.equal(result.draft?.source, URL_);
});

test('the address of a page that holds the recipe is never fetched, even one that would answer', async t => {
  assert.equal((await send(t, { url: local(), html: fixture('recipe') })).status, 'recipe');
});

test('a page sent with no recipe in it, such as one still loading, has its link read', async () => {
  for (const html of ['<h1>Weeknight Tomato Soup</h1>', 7]) {
    const before = asked;
    const request = new Request('http://julia.example/api/recipe-import', { method: 'POST', body: JSON.stringify({ url: local(), html }) });
    await importFromRequest(request, importDeadline(Date.now()), { allowLocalPages: true });
    assert.equal(asked, before + 1);
  }
});

test('the recipe data may come beside the page instead of in it', async t => {
  const [, block] = /<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s.exec(fixture('recipe'))!;
  for (const jsonLd of [[JSON.parse(block)], [block], JSON.parse(block)]) {
    const result = await send(t, { url: URL_, html: '<h1>Soup</h1>', jsonLd });
    assert.equal(result.draft?.title, 'Weeknight Tomato Soup');
  }
});

test('recipe data nested too deeply to send back is passed over', () => {
  let deep: unknown = 'x';
  for (let depth = 0; depth < 3000; depth += 1) deep = [deep];
  const body = `{"url":"${URL_}","html":"<h1>Soup</h1>","jsonLd":${'['.repeat(100_000)}${']'.repeat(100_000)}}`;
  assert.equal(readBrowserPage(JSON.parse(body)).status, 'no-recipe');
  assert.equal(readBrowserPage({ url: URL_, html: '<h1>Soup</h1>', jsonLd: [deep] }).status, 'no-recipe');
});

test('a heading the reader never saw is not the title', async t => {
  const unseen = '<!-- <h1>Old Draft</h1> --><template><h1>Related Recipes</h1></template>';
  const result = await send(t, { url: URL_, html: fixture('no-data').replace('<body>', `<body>${unseen}`) });
  assert.equal(result.draft?.title, 'Gran’s Pancakes');
});

test('with no recipe data the page text is read, without scripts, frames or handlers', async t => {
  const result = await send(t, { url: 'https://gran.example/pancakes', html: fixture('no-data') });
  assert.equal(result.status, 'recipe');
  assert.equal(result.draft?.title, 'Gran’s Pancakes');
  assert.equal(result.draft?.ingredients, '1 cup flour\n2 eggs\n1 1/2 cups milk\n1 tablespoon butter');
  assert.equal(result.draft?.steps.split('\n')[0], 'Whisk the flour, eggs and milk into a smooth batter.');
  assert.doesNotMatch(JSON.stringify(result.draft), /savings|nonsense|filler|alert|<|window/);
  assert.equal(result.draft?.source, 'https://gran.example/pancakes');
});

test('a page with no recipe is read as having none, and gives no draft', () => {
  assert.deepEqual(readBrowserPage({ url: URL_, html: fixture('no-recipe') }), { status: 'no-recipe' });
});

test('a request over the size limit is too big, and is not read to the end', async t => {
  assert.deepEqual(await send(t, { url: URL_, html: 'a'.repeat(MAX_REQUEST_BYTES) }), { status: 'too-big' });
  let cancelled = false;
  const endless = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(65536)); }, cancel() { cancelled = true; } });
  const request = new Request('http://julia.example/api/recipe-import', { method: 'POST', body: endless, duplex: 'half' } as RequestInit);
  assert.equal((await importFromRequest(request, importDeadline(Date.now()))).status, 'too-big');
  assert.equal(cancelled, true);
});

test('only a web address is taken', async t => {
  for (const url of [undefined, 7, '', 'soup', 'file:///etc/passwd', 'javascript:alert(1)', 'https://me:secret@kitchen.example/', `https://kitchen.example/${'a'.repeat(2000)}`]) {
    assert.deepEqual(await send(t, { url, html: fixture('recipe') }), { status: 'bad-address' }, String(url));
  }
});

test('a hostile page is read in reasonable time', { timeout: 5000 }, () => {
  for (const piece of ['<', '<a ', '<a b="', '<svg>', '<!--', '</', '&amp']) {
    assert.equal(readBrowserPage({ url: URL_, html: piece.repeat(Math.floor(1_000_000 / piece.length)) }).status, 'no-recipe', piece);
  }
});
