// The whole smoke in a real browser, with the live address answered from here: a page that
// redirects elsewhere must not be handed the signed-in session.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { LIVE, smoke } from './smoke.ts';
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
