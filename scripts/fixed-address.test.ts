import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { servesCommit, servesDirectly } from './fixed-address.ts';

async function host(t: { after: (done: () => void) => void }, answer: RequestListener) {
  const server: Server = createServer(answer);
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const health = (commit: string): RequestListener => (_, response) => response.end(JSON.stringify({ status: 'ok', commit }));

test('an address that redirects to a host serving the commit does not serve it, and that host is not asked', async t => {
  let asked = 0;
  const other = await host(t, (request, response) => { asked += 1; health('abc')(request, response); });
  const fixed = await host(t, (_, response) => response.writeHead(308, { location: `${other}/api/health` }).end());
  assert.equal(await servesDirectly(fixed, 'abc'), false);
  assert.equal(asked, 0);
});

test('an address that answers with the commit itself serves it, and no other commit', async t => {
  const fixed = await host(t, health('abc'));
  assert.equal(await servesDirectly(fixed, 'abc'), true);
  assert.equal(await servesDirectly(fixed, 'def'), false);
  const failing = await host(t, (_, response) => response.writeHead(500).end(JSON.stringify({ commit: 'abc' })));
  assert.equal(await servesDirectly(failing, 'abc'), false);
  for (const answer of ['{"status":"ok"}', 'not json']) assert.equal(servesCommit(answer, 'abc'), false);
});
