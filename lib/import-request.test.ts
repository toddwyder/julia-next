import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

import { IMPORT_MS, importDeadline } from './import-deadline.ts';
import { importFromRequest } from './import-request.ts';

// The test's own recipe page, to see whether anything is asked for.
let server: Server;
let asked = 0;
before(async () => {
  server = createServer((_request, response) => { asked += 1; response.end('<title>Kitchen</title>'); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
after(() => { server.closeAllConnections(); server.close(); });
const page = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/stew`;
const post = (body: BodyInit) => new Request('http://julia.example/api/recipe-import', { method: 'POST', body, duplex: 'half' } as RequestInit);

test('a request body that never finishes arriving is given up on in time', { timeout: 3000 }, async () => {
  const stalled = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"url":')); } });
  const started = Date.now();
  const result = await importFromRequest(post(stalled), importDeadline(Date.now() - IMPORT_MS + 200), { allowLocalPages: true });
  assert.equal(result.status, 'timeout');
  assert.ok(Date.now() - started < 2000);
});

test('once the deadline has passed nothing is fetched, and the answer is a timeout', { timeout: 3000 }, async () => {
  const result = await importFromRequest(post(JSON.stringify({ url: page() })), importDeadline(Date.now() - IMPORT_MS - 1), { allowLocalPages: true });
  assert.equal(result.status, 'timeout');
  assert.equal(asked, 0);
});

test('with no time left the request body is not even read', { timeout: 3000 }, async () => {
  const request = post(JSON.stringify({ url: page() }));
  await importFromRequest(request, importDeadline(Date.now() - IMPORT_MS - 1), { allowLocalPages: true });
  assert.equal(request.bodyUsed, false);
});

test('a body still arriving when time runs out is cancelled, not left running', { timeout: 3000 }, async () => {
  let cancelled = false;
  const stalled = new ReadableStream({ cancel() { cancelled = true; } });
  await importFromRequest(post(stalled), importDeadline(Date.now() - IMPORT_MS + 200), { allowLocalPages: true });
  assert.equal(cancelled, true);
});

test('a body that arrives in pieces is read whole', { timeout: 3000 }, async () => {
  const text = new TextEncoder().encode(JSON.stringify({ url: page() }));
  const pieces = new ReadableStream({ start(controller) { controller.enqueue(text.slice(0, 7)); controller.enqueue(text.slice(7)); controller.close(); } });
  const before = asked;
  assert.equal((await importFromRequest(post(pieces), importDeadline(Date.now()), { allowLocalPages: true })).status, 'no-recipe');
  assert.equal(asked, before + 1);
});
