import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';

import { askingElsewhere, askSite, fetchRecipePage, isPublicAddress, send as askSource, type Ask, type PageResult, type Reply } from './fetch-recipe-page.ts';
import { requestsFor } from './other-sources.ts';

// A small recipe site on this machine. The guard refuses it unless a test asks
// for local pages, and even then lets through 127.0.0.1 alone.
const page = (title = 'Lantern Bean Stew') => `<!doctype html><html><head><title>Kitchen</title><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Recipe', name: title, recipeYield: '4 servings', totalTime: 'PT25M',
  recipeIngredient: ['2 cups beans', '1 onion'], recipeInstructions: ['Chop the onion.', 'Simmer the beans.'],
})}</script></head><body>PRIVATE BODY TEXT</body></html>`;
const html = { 'Content-Type': 'text/html; charset=utf-8' };
const send = (body: string | Buffer, headers: Record<string, string> = html, status = 200): RequestListener => (_request, response) => { response.writeHead(status, headers); response.end(body); };
const redirect = (location: string) => send('', { Location: location }, 302);

const pages: Record<string, RequestListener> = {
  '/recipe': send(page()),
  '/plain': send('<p>No recipe here</p>'),
  '/gzip': send(gzipSync(page()), { ...html, 'Content-Encoding': 'gzip' }),
  '/br': send(brotliCompressSync(page()), { ...html, 'Content-Encoding': 'br' }),
  '/deflate': send(deflateSync(page()), { ...html, 'Content-Encoding': 'deflate' }),
  '/raw-deflate': send(deflateRawSync(page()), { ...html, 'Content-Encoding': 'deflate' }),
  '/broken-gzip': send('not gzip', { ...html, 'Content-Encoding': 'gzip' }),
  '/latin': send(Buffer.from(page('Crème café'), 'latin1'), { 'Content-Type': 'text/html; charset=iso-8859-1' }),
  '/latin-meta': send(Buffer.from(page('Crème café').replace('<head>', '<head><meta charset="iso-8859-1">'), 'latin1'), { 'Content-Type': 'text/html' }),
  '/bomb': send(gzipSync(Buffer.concat([Buffer.alloc(200_000, 32), Buffer.from(page())])), { ...html, 'Content-Encoding': 'gzip' }),
  '/early': send(page() + ' '.repeat(200_000)),
  '/pdf': send('%PDF', { 'Content-Type': 'application/pdf' }),
  '/refused': send('Payment required', html, 402),
  '/challenge': send('<title>Just a moment...</title>', { ...html, 'cf-mitigated': 'challenge' }, 200),
  '/refused-with-recipe': send(page(), html, 403),
  '/sign-in-with-recipe': send(page(), html, 401),
  '/gone': send('', html, 404),
  '/broken': send('', html, 500),
  '/slow': () => {},
  '/stalls': (_request, response) => { response.writeHead(200, html); response.write('<html>'); },
  '/moved': redirect('/recipe?from=moved#top'),
  '/loop': redirect('/loop'),
  '/to-private': redirect('http://10.0.0.1/recipe'),
  '/to-metadata': redirect('http://169.254.169.254/latest/meta-data/'),
  '/to-localhost': redirect('http://localhost/recipe'),
  '/to-file': redirect('file:///etc/passwd'),
  '/sign-in': send('', html, 401),
  '/human-check': send('<title>Verify you are human</title><body>Press and hold.</body>'),
};

let server: Server;
let site: string;
before(async () => {
  server = createServer((request, response) => pages[new URL(request.url!, 'http://x').pathname](request, response)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

type Options = Parameters<typeof fetchRecipePage>[1];
const read = (path: string, options?: Options) => fetchRecipePage(`${site}${path}`, { allowLocalPages: true, ...options });
const status = async (path: string, options?: Options) => (await read(path, options)).status;

test('a recipe page becomes a draft, and nothing else from the page comes back', async () => {
  const result = await read('/recipe');
  assert.ok(result.status === 'recipe');
  assert.equal(result.via, 'site');
  assert.equal(result.draft.title, 'Lantern Bean Stew');
  assert.equal(result.draft.ingredients, '2 cups beans\n1 onion');
  assert.equal(result.draft.totalMinutes, 25);
  assert.equal(result.draft.source, `${site}/recipe`);
  assert.deepEqual(Object.keys(result).sort(), ['draft', 'status', 'via']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE BODY/);
});

test('compressed pages and older character sets read the same', async () => {
  for (const path of ['/gzip', '/br', '/deflate', '/raw-deflate']) assert.equal((await read(path)).draft?.title, 'Lantern Bean Stew', path);
  for (const path of ['/latin', '/latin-meta']) assert.equal((await read(path)).draft?.title, 'Crème café', path);
});

test('each way a page can fail has its own answer', async () => {
  const expected: Record<string, string> = { '/plain': 'no-recipe', '/refused': 'blocked', '/challenge': 'blocked', '/gone': 'not-found', '/broken': 'unreachable', '/broken-gzip': 'unreachable', '/pdf': 'not-a-page', '/loop': 'unreachable' };
  for (const [path, answer] of Object.entries(expected)) assert.equal(await status(path), answer, path);
  for (const path of ['/slow', '/stalls']) assert.equal(await status(path, { timeLimitMs: 200 }), 'timeout', path);
});

test('reading stops at the size limit, counted after decompression', async () => {
  assert.equal(await status('/bomb', { maxBytes: 100_000 }), 'no-recipe');
  assert.equal(await status('/early', { maxBytes: 100_000 }), 'recipe');
});

test('the source is the address the recipe was finally read from', async () => {
  assert.equal((await read('/moved')).draft?.source, `${site}/recipe?from=moved`);
});

test('a redirect into a private network, or away from the web, is refused', async () => {
  for (const path of ['/to-private', '/to-metadata', '/to-localhost', '/to-file']) assert.equal(await status(path), 'bad-address', path);
});

test('an address that is private, disguised, or not a plain web address is refused', async () => {
  const port = (server.address() as AddressInfo).port;
  for (const address of [
    `http://127.0.0.1:${port}/recipe`, 'http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://0/', 'http://10.1.2.3/',
    'http://172.16.0.1/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://169.254.169.254/', 'http://224.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[64:ff9b::a00:1]/', 'http://[2002:7f00:1::]/',
    'https://kitchen.example:8443/', 'http://kitchen.example:22/', 'https://me:secret@kitchen.example/', 'ftp://kitchen.example/', 'file:///etc/passwd',
    'javascript:alert(1)', 'kitchen', '', null, 42, `https://kitchen.example/${'x'.repeat(2000)}`,
  ]) assert.equal((await fetchRecipePage(address)).status, 'bad-address', String(address).slice(0, 60));
});

test('allowing local pages allows 127.0.0.1 and no other private address', async () => {
  for (const address of ['http://localhost/', 'http://10.0.0.1/', 'http://127.0.0.2/', 'http://[::1]/']) {
    assert.equal((await fetchRecipePage(address, { allowLocalPages: true })).status, 'bad-address', address);
  }
});

test('ordinary public addresses pass the guard', () => {
  for (const address of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::1']) assert.equal(isPublicAddress(address), true, address);
  for (const address of ['::ffff:8.8.8.8', '2001:db8::1', 'ff02::1', 'kitchen.example', '']) assert.equal(isPublicAddress(address), false, address);
});

const asking = (path: string, timeLimitMs = 9000) =>
  askSite(`${site}${path}`, { signal: AbortSignal.timeout(timeLimitMs), allowLocalPages: true, maxBytes: 100_000 });

test('a refused page that still has the recipe in its code is read from it', async () => {
  const { result, askElsewhere } = await asking('/refused-with-recipe');
  assert.equal(result.via, 'refused-page');
  assert.equal(result.draft?.source, `${site}/refused-with-recipe`);
  assert.equal(askElsewhere, undefined);
});

test('other sources are asked after a refusal, a bot check, a failure or silence', async () => {
  for (const [path, answer] of [['/refused', 'blocked'], ['/challenge', 'blocked'], ['/human-check', 'blocked'], ['/broken', 'unreachable'], ['/slow', 'timeout']] as const) {
    const { result, askElsewhere } = await asking(path, path === '/slow' ? 200 : 9000);
    assert.equal(result.status, answer, path);
    assert.equal(askElsewhere?.pathname, path, path);
  }
});

test('other sources are not asked about a sign-in, a missing page, or a page that answered', async () => {
  const expected: Record<string, string> = { '/sign-in': 'blocked', '/sign-in-with-recipe': 'blocked', '/gone': 'not-found', '/plain': 'no-recipe', '/pdf': 'not-a-page', '/to-private': 'bad-address' };
  for (const [path, answer] of Object.entries(expected)) {
    const { result, askElsewhere } = await asking(path);
    assert.equal(result.status, answer, path);
    assert.equal(askElsewhere, undefined, path);
  }
});

test('a bot check served as a success is a refusal', async () => {
  assert.equal(await status('/human-check'), 'blocked');
});

test('the site itself gets no longer than the whole import has', async () => {
  const started = Date.now();
  assert.equal(await status('/slow', { totalLimitMs: 200 }), 'timeout');
  assert.ok(Date.now() - started < 3000);
});

// What is made of each reply when a site has refused. Nothing here asks anyone: the replies are data.
const PAGE = 'https://kitchen.example/recipes/lantern-bean-stew';
const REFUSED: PageResult = { status: 'blocked' };
const COPY = `https://web.archive.org/web/20260312090000id_/${PAGE}`;
const LISTING = JSON.stringify({ archived_snapshots: { closest: { timestamp: '20260312090000', url: `http://web.archive.org/web/20260312090000/${PAGE}` } } });
const recipeAt = (canonical: string, name: string) => `<link rel="canonical" href="${canonical}"><script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe', name, recipeIngredient: ['1 cup lantern beans'], recipeInstructions: ['Simmer the beans.'],
})}</script>`;

/** The reader's answer about a page, as it sends it. */
const readerSays = (html: string, httpStatus = 200) => JSON.stringify({ code: 200, data: { httpStatus, html } });

function followed(...replies: ([string, string] | null)[]) {
  const steps = askingElsewhere(requestsFor(PAGE)!, new URL(PAGE), REFUSED);
  const asked: Ask[] = [];
  let step = steps.next();
  while (!step.done) {
    asked.push(step.value);
    const sent = replies[asked.length - 1];
    step = steps.next(sent ? { url: new URL(sent[0]), status: 200, text: sent[1] } satisfies Reply : null);
  }
  return { sources: asked.map(ask => ask.source), addresses: asked.map(ask => ask.address), result: step.value };
}

test('a reader page that names the page asked for is used, and nothing else is asked', () => {
  const { sources, result } = followed(['https://r.jina.ai/', readerSays(recipeAt(PAGE, 'Lantern Bean Stew'))]);
  assert.deepEqual(sources, ['reader']);
  assert.equal(result.draft?.title, 'Lantern Bean Stew');
});

test('a reader page that names a different page is turned down, and the archive is asked', () => {
  const substitute = recipeAt('https://kitchen.example/recipes/plum-tart', 'Plum Tart');
  const { sources, result } = followed(['https://r.jina.ai/', readerSays(substitute)], null);
  assert.deepEqual(sources, ['reader', 'archive']);
  assert.deepEqual(result, { ...REFUSED, tried: 'reader=other-page archive=index-no-answer' });
});

test('when the reader gives nothing, the archive\'s copy is asked for and used', () => {
  const { sources, addresses, result } = followed(null, ['https://archive.org/', LISTING], [COPY, recipeAt(PAGE, 'Lantern Bean Stew')]);
  assert.deepEqual(sources, ['reader', 'archive', 'archive']);
  assert.equal(addresses[2], COPY);
  assert.equal(result.status === 'recipe' && result.via, 'archive');
});

test('a page the reader finds gone is "not found", not a site that blocks Julia', () => {
  // As Serious Eats answers: its own "Page Not Found" page, which names itself.
  const notFound = '<title>Page Not Found</title><link rel="canonical" href="https://kitchen.example/404">';
  const { result } = followed(['https://r.jina.ai/', readerSays(notFound, 404)], ['https://archive.org/', '{}']);
  assert.deepEqual(result, { status: 'not-found', tried: 'reader=page-404 archive=no-copy' });
});

test('a page that is gone is still read from a saved copy', () => {
  const { result } = followed(['https://r.jina.ai/', readerSays('', 410)], ['https://archive.org/', LISTING], [COPY, recipeAt(PAGE, 'Lantern Bean Stew')]);
  assert.equal(result.status === 'recipe' && result.via, 'archive');
  assert.equal(result.tried, 'reader=page-410 archive=ok');
});

test('a source that turns Julia down is named with its status', () => {
  const steps = askingElsewhere(requestsFor(PAGE)!, new URL(PAGE), REFUSED);
  steps.next();
  steps.next({ url: new URL('https://r.jina.ai/'), status: 401, text: null });
  const { value } = steps.next({ url: new URL('https://archive.org/'), status: 429, text: null });
  assert.equal((value as PageResult).tried, 'reader=refused-401 archive=index-refused-429');
  assert.equal((value as PageResult).status, 'reader-refused');
});

test('when neither has it, the site\'s refusal is the answer', () => {
  for (const replies of [[null, null], [null, ['https://archive.org/', '{}']], [null, ['https://archive.org/', LISTING], null]] as const) {
    assert.equal(followed(...replies as unknown as ([string, string] | null)[]).result.status, 'blocked');
  }
});

test('the headers asked for go out with the request', async t => {
  let received: Record<string, string | string[] | undefined> = {};
  const wire = createServer((request, response) => { received = request.headers; response.end('ok'); }).listen(0, '127.0.0.1');
  await once(wire, 'listening');
  t.after(() => { wire.closeAllConnections(); wire.close(); });
  const address = `http://127.0.0.1:${(wire.address() as AddressInfo).port}/`;
  const reply = await askSource({ source: 'reader', address, headers: { Accept: 'application/json', 'X-Return-Format': 'html' } }, AbortSignal.timeout(5000), { allowLocalPages: true, maxBytes: 100 });
  assert.equal(reply?.text, 'ok');
  assert.equal(received.accept, 'application/json');
  assert.equal(received['x-return-format'], 'html');
});
