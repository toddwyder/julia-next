import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';

import { fetchRecipePage, isPublicAddress } from './fetch-recipe-page.ts';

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
};

// Stand-ins for the reader and the web archive. Each test says what they hold.
const holds: { reader?: string; archive?: string; timestamp?: unknown; indexGivesUp?: number } = {};
const asked: string[] = [];
const elsewhere: RequestListener = (request, response) => {
  asked.push(request.url!);
  const answer = (body: string | undefined, type = 'text/html') => { response.writeHead(body === undefined ? 403 : 200, { 'Content-Type': type }); response.end(body); };
  if (request.url!.startsWith('/reader/')) return answer(holds.reader);
  if (request.url!.startsWith('/index?')) {
    if (holds.indexGivesUp) {
      holds.indexGivesUp -= 1;
      return answer(JSON.stringify({ archived_snapshots: {}, error: { code: 'timeout' } }), 'application/json');
    }
    const closest = holds.timestamp === undefined ? undefined : { timestamp: holds.timestamp };
    return answer(JSON.stringify({ archived_snapshots: { closest } }), 'application/json');
  }
  return answer(holds.archive);
};
let server: Server;
let site: string;
before(async () => {
  server = createServer((request, response) => (pages[new URL(request.url!, 'http://x').pathname] ?? elsewhere)(request, response)).listen(0, '127.0.0.1');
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

const otherSources = () => ({ reader: `${site}/reader/`, archiveIndex: `${site}/index`, archiveCopies: `${site}/web/` });
const blocked = async (path: string, has: typeof holds, options?: Options) => {
  Object.assign(holds, { reader: undefined, archive: undefined, timestamp: undefined, indexGivesUp: 0 }, has);
  asked.length = 0;
  return read(path, { otherSources: otherSources(), ...options });
};

test('a refused page that still has the recipe in its code is read from it, and nobody else is asked', async () => {
  const result = await blocked('/refused-with-recipe', {});
  assert.equal(result.via, 'refused-page');
  assert.equal(result.draft?.source, `${site}/refused-with-recipe`);
  assert.deepEqual(asked, []);
});

test('a refused page is asked of the reader, then of the web archive, and keeps its own address', async () => {
  const byReader = await blocked('/challenge', { reader: page('From the reader') });
  assert.equal(byReader.via, 'reader');
  assert.equal(byReader.draft?.title, 'From the reader');
  assert.equal(byReader.draft?.source, `${site}/challenge`);
  assert.deepEqual(asked, [`/reader/${site}/challenge`]);

  // The reader answers with a bot check of its own, so the archive is next.
  const byArchive = await blocked('/refused', { reader: '<title>Just a moment...</title>', timestamp: '20260101000000', archive: page('From the archive') });
  assert.equal(byArchive.via, 'archive');
  assert.equal(byArchive.draft?.title, 'From the archive');
  assert.equal(byArchive.draft?.source, `${site}/refused`);
  assert.deepEqual(asked.slice(1), [`/index?url=${encodeURIComponent(`${site}/refused`)}`, `/web/20260101000000id_/${site}/refused`]);
});

test('an archive index that gives up is asked once more', async () => {
  const held = { timestamp: '20260101000000', archive: page() };
  assert.equal((await blocked('/refused', { ...held, indexGivesUp: 1 })).via, 'archive');
  assert.equal((await blocked('/refused', { ...held, indexGivesUp: 2 })).status, 'blocked');
});

test('a site that fails or says nothing is asked of the others too', async () => {
  for (const [path, options] of [['/broken', {}], ['/slow', { timeLimitMs: 200 }]] as const) {
    assert.equal((await blocked(path, { reader: page() }, options)).via, 'reader', path);
  }
});

test('when nobody has the recipe, the answer is what the site said', async () => {
  for (const has of [{}, { timestamp: 'not-a-time' }, { timestamp: '20260101000000' }]) {
    assert.deepEqual(await blocked('/refused', has), { status: 'blocked' });
  }
  assert.deepEqual(await blocked('/broken', {}), { status: 'unreachable' });
});

test('the others are not asked about a sign-in, a missing page, or a page that answered', async () => {
  const expected: Record<string, string> = { '/sign-in': 'blocked', '/sign-in-with-recipe': 'blocked', '/gone': 'not-found', '/plain': 'no-recipe', '/pdf': 'not-a-page', '/to-private': 'bad-address' };
  for (const [path, answer] of Object.entries(expected)) {
    assert.equal((await blocked(path, { reader: page() })).status, answer, path);
    assert.deepEqual(asked, [], path);
  }
});

test('a local run asks nobody else unless it names them', async () => {
  asked.length = 0;
  assert.equal(await status('/refused'), 'blocked');
  assert.deepEqual(asked, []);
});

test('asking elsewhere ends at the overall time limit', async () => {
  const hanging = { reader: `${site}/slow?`, archiveIndex: `${site}/slow`, archiveCopies: `${site}/web/` };
  const started = Date.now();
  assert.equal((await read('/refused', { otherSources: hanging, totalLimitMs: 300 })).status, 'blocked');
  assert.ok(Date.now() - started < 3000);
});
