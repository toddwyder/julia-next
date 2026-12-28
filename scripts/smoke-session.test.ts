// The whole smoke in a real browser, with the live address answered from here: a page that
// redirects elsewhere must not be handed the signed-in session.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { LIVE, smoke, writeSession } from './smoke.ts';
import { TEST_EMAIL } from '../lib/test-household.ts';

const COMMIT = 'a'.repeat(40);
const page = (words: string) => ({ status: 200, contentType: 'text/html', body: `<p>${words}</p>` });

/** What the smoke sends by itself, up to the point where it opens the signed-in site. */
const send = (async (url: string) => {
  if (url === `${LIVE}/api/health`) return Response.json({ status: 'ok', commit: COMMIT });
  if (url.includes('signInWithPassword')) return Response.json({ idToken: 'token-1', email: TEST_EMAIL, localId: 'u', refreshToken: 'r' });
  if (url.endsWith('/testHousehold/members')) return Response.json({ fields: { emails: { arrayValue: { values: [{ stringValue: TEST_EMAIL }] } } } });
  if (url.includes('/testRecipes')) return Response.json({});
  if (url === `${LIVE}/api/recipe-events`) return new Response(null, { status: 204 });
  return new Response('', { status: 403 });
}) as typeof fetch;

test('a browser redirected to another origin is not given the session', async t => {
  const elsewhere = createServer((_, response) => response.end('<p>not Julia</p>'));
  await new Promise<void>(done => elsewhere.listen(0, '127.0.0.1', done));
  const other = `http://127.0.0.1:${(elsewhere.address() as { port: number }).port}`;
  const reports = mkdtempSync(join(tmpdir(), 'julia-smoke-test-'));
  t.after(() => { elsewhere.close(); rmSync(reports, { recursive: true, force: true }); });
  process.env.JULIA_SMOKE_REPORTS = reports;
  process.env.JULIA_SMOKE_COMMIT = COMMIT;

  const said: string[] = [];
  const exit = await smoke(line => said.push(line), reports, {
    address: LIVE, send, secret: async () => 'a-password-that-is-long',
    onContext: context => context.route(`${LIVE}/**`, (route: any) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/health') return route.fulfill({ status: 302, headers: { location: `${other}/` } });
      return route.fulfill(page(path === '/' ? 'what are we cooking today?' : `Signed in as ${TEST_EMAIL}`));
    }),
  });
  assert.equal(exit, 1, said.join('\n'));
  assert.match(said.join('\n'), /FAIL {2}the site opens the test household: .*so nothing was written/);
});

/** A page served from this machine, a real browser, and whether anything was stored. */
async function served(t: TestContext) {
  const server = createServer((request, response) => {
    if (request.url === '/api/health') return void response.writeHead(302, { location: '/moved' }).end();
    response.end('<p>here</p>');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const stored = async () => { await page.goto(origin); return page.evaluate(() => indexedDB.databases().then(found => found.length)); };
  return { page, origin, stored };
}

const entry = { fbase_key: 'k', value: 'token-1' };

test('the session is not written after any redirect, even one that stays on the origin', async t => {
  const { page, origin, stored } = await served(t);
  await assert.rejects(writeSession(page, origin, entry), /redirected to .*nothing was written/);
  assert.equal(await stored(), 0);
});

test('the session is not written when the page has left the origin without a redirect', async t => {
  const { page, origin, stored } = await served(t);
  // The answer came from the verified address; the page then moved on by itself.
  const moved = {
    goto: async () => { await page.goto(`${origin.replace('127.0.0.1', 'localhost')}/page`); return { request: () => ({ redirectedFrom: () => null }) }; },
    evaluate: page.evaluate.bind(page), url: () => page.url(),
  };
  await assert.rejects(writeSession(moved, origin, entry), /the page is on http:\/\/localhost:\d+, not .*nothing was written/);
  assert.equal(await page.evaluate(() => indexedDB.databases().then(found => found.length)), 0);
});
