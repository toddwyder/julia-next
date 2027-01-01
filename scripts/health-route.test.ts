// health-route.test.ts -- JUL-44 step 4, seam S1.
//
// The health endpoint is what scripts/uptime-check.ts and scripts/fixed-address.ts ask, and it is
// also why a Node server runtime boots in production at all: a Next.js app with no dynamic route is
// built all-static, so `instrumentation.js`'s `register()` never runs and the boot telemetry never
// fires. With Cache Components a GET handler is prerendered unless it reads something of the request.
//
// The handler uses only the web-standard `Response`, so this runs under
// `node --test` with no node_modules installed.
import test from 'node:test';
import assert from 'node:assert/strict';

import { GET } from '../app/api/health/route.js';

const REQUEST = new Request('http://julia.example/api/health');

test('GET /api/health returns 200 JSON with the exact health body', async () => {
  const response = await GET(REQUEST);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('the health route reads the request it was sent, so it is never built as a static page', async () => {
  let read = false;
  await GET({ get headers() { read = true; return new Headers(); } } as unknown as Request);
  assert.equal(read, true);
});
