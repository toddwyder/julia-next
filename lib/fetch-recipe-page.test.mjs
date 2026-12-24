import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';

import { fetchRecipePage, isPublicAddress } from './fetch-recipe-page.js';

// A small recipe site on this machine. The guard refuses it unless a test asks
// for local pages, and even then lets through 127.0.0.1 alone.
const page = (title = 'Lantern Bean Stew') => `<!doctype html><html><head><title>Kitchen</title><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Recipe', name: title, recipeYield: '4 servings', totalTime: 'PT25M',
  recipeIngredient: ['2 cups beans', '1 onion'], recipeInstructions: ['Chop the onion.', 'Simmer the beans.'],
})}</script></head><body>PRIVATE BODY TEXT</body></html>`;
const html = { 'Content-Type': 'text/html; charset=utf-8' };
const send = (body, headers = html, status = 200) => (_request, response) => { response.writeHead(status, headers); response.end(body); };
const redirect = location => send('', { Location: location }, 302);

const pages = {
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
  '/challenge': send(page(), { ...html, 'cf-mitigated': 'challenge' }, 200),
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
};
let server;
let site;
before(async () => {
  server = createServer((request, response) => pages[new URL(request.url, 'http://x').pathname](request, response)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const read = (path, options) => fetchRecipePage(`${site}${path}`, { allowLocalPages: true, ...options });
const status = async (path, options) => (await read(path, options)).status;

test('a recipe page becomes a draft, and nothing else from the page comes back', async () => {
  const result = await read('/recipe');
  assert.equal(result.status, 'recipe');
  assert.equal(result.draft.title, 'Lantern Bean Stew');
  assert.equal(result.draft.ingredients, '2 cups beans\n1 onion');
  assert.equal(result.draft.totalMinutes, 25);
  assert.equal(result.draft.source, `${site}/recipe`);
  assert.deepEqual(Object.keys(result).sort(), ['draft', 'status']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE BODY/);
});

test('compressed pages and older character sets read the same', async () => {
  for (const path of ['/gzip', '/br', '/deflate', '/raw-deflate']) assert.equal((await read(path)).draft?.title, 'Lantern Bean Stew', path);
  for (const path of ['/latin', '/latin-meta']) assert.equal((await read(path)).draft?.title, 'Crème café', path);
});

test('each way a page can fail has its own answer', async () => {
  const expected = { '/plain': 'no-recipe', '/refused': 'blocked', '/challenge': 'blocked', '/gone': 'not-found', '/broken': 'unreachable', '/broken-gzip': 'unreachable', '/pdf': 'not-a-page', '/loop': 'unreachable' };
  for (const [path, answer] of Object.entries(expected)) assert.equal(await status(path), answer, path);
  for (const path of ['/slow', '/stalls']) assert.equal(await status(path, { timeLimitMs: 200 }), 'timeout', path);
});

test('reading stops at the size limit, counted after decompression', async () => {
  assert.equal(await status('/bomb', { maxBytes: 100_000 }), 'no-recipe');
  assert.equal(await status('/early', { maxBytes: 100_000 }), 'recipe');
});

test('the source is the address the recipe was finally read from', async () => {
  assert.equal((await read('/moved')).draft.source, `${site}/recipe?from=moved`);
});

test('a redirect into a private network, or away from the web, is refused', async () => {
  for (const path of ['/to-private', '/to-metadata', '/to-localhost', '/to-file']) assert.equal(await status(path), 'bad-address', path);
});

test('an address that is private, disguised, or not a plain web address is refused', async () => {
  const port = server.address().port;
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
