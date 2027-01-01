// Every place a request ends in a log line says when a headless browser caused it (JUL-533).
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { onRequestError } from '../instrumentation.ts';
import { captureApplicationError } from './delivery-events.ts';
import { recordImport } from './record-import.ts';
import { handleRecipeReading, logReading } from './recipe-reading/handle-request.ts';
import { recordRecipeEvent } from './recipe-events.ts';

const HEADLESS = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36';
const CHROME = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const BOTH = [HEADLESS, CHROME];
const MARKS = ['headless', undefined];

type Line = Record<string, unknown>;

/** What one writer sends Axiom and puts in the server's log, with production's settings. */
async function written(t: TestContext, write: () => unknown) {
  const axiom: Line[] = [];
  const before = { ...process.env };
  Object.assign(process.env, { AXIOM_TOKEN: 't', AXIOM_DATASET: 'd', VERCEL_ENV: 'production' });
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  const fetched = t.mock.method(globalThis, 'fetch', async (_url: unknown, init: { body: string }) => {
    axiom.push(...JSON.parse(init.body));
    return Response.json({ ingested: 1, failed: 0 });
  });
  const logged = t.mock.method(console, 'info', () => {});
  try {
    await write();
    return { axiom, server: logged.mock.calls.map(call => JSON.parse(String(call.arguments[0])) as Line) };
  } finally {
    fetched.mock.restore();
    logged.mock.restore();
    process.env = before;
  }
}

/** The marks on a headless browser's lines and on an ordinary one's. */
async function marks(t: TestContext, write: (userAgent: string) => unknown) {
  const seen = [];
  for (const userAgent of BOTH) {
    const { axiom, server } = await written(t, () => write(userAgent));
    assert.ok(!JSON.stringify([axiom, server]).includes('Mozilla'), 'no user agent is logged');
    seen.push({ axiom: axiom.map(line => line.browser), server: server.map(line => line.browser) });
  }
  return seen;
}

test('a recipe event’s Axiom line is marked', async t => {
  const seen = await marks(t, userAgent => recordRecipeEvent({ action: 'load', outcome: 'ok' }, { userAgent }));
  assert.deepEqual(seen.map(one => one.axiom), MARKS.map(mark => [mark]));
});

test('an import’s Axiom line and server line are marked', async t => {
  const seen = await marks(t, userAgent => recordImport({ status: 'failed' }, 5, userAgent));
  assert.deepEqual(seen, MARKS.map(mark => ({ axiom: [mark], server: [mark] })));
});

test('a reading’s Axiom line and server line are marked', async t => {
  const seen = await marks(t, userAgent => logReading({ outcome: 'ok' }, userAgent));
  assert.deepEqual(seen, MARKS.map(mark => ({ axiom: [mark], server: [mark] })));
});

test('a reading that fails on the server is marked in the log', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  for (const userAgent of BOTH) {
    // No settings at all, which the handler cannot read.
    await handleRecipeReading(new Request('http://julia.example/', { headers: { 'user-agent': userAgent } }), { env: null as never });
  }
  assert.deepEqual(logged.mock.calls.map(call => call.arguments), [['recipe-reading failed browser=headless'], ['recipe-reading failed']]);
});

test('a page or route crash’s server line is marked', async t => {
  const before = process.env.NEXT_RUNTIME;
  process.env.NEXT_RUNTIME = 'nodejs';
  t.after(() => { if (before === undefined) delete process.env.NEXT_RUNTIME; else process.env.NEXT_RUNTIME = before; });
  const seen = await marks(t, userAgent => onRequestError(new Error('fixture'), { path: '/', method: 'GET', headers: { 'user-agent': userAgent } }, { routePath: '/', routeType: 'render' } as never));
  assert.deepEqual(seen.map(one => one.server), MARKS.map(mark => [mark]));
});

/** The tags Sentry is handed. */
async function tags(report: (options: object) => Promise<unknown>) {
  const handed: Line[] = [];
  await report({
    env: { NEXT_PUBLIC_SENTRY_DSN: 'fixture', VERCEL_ENV: 'production' },
    sentryImpl: { init() {}, captureException: (_: unknown, context: { tags: Line }) => { handed.push(context.tags); return 'event-1'; }, flush: async () => true },
  });
  return handed;
}

test('a headless browser’s failure still reaches Sentry, tagged', async () => {
  for (const [userAgent, mark] of [[HEADLESS, { browser: 'headless' }], [CHROME, {}]] as const) {
    const handed = await tags(options => recordRecipeEvent({ action: 'load', outcome: 'failed' }, { ...options, userAgent }));
    assert.deepEqual(handed, [{ route: '/api/recipe-events', routeType: 'route', ...mark }]);
  }
});

test('a caught error is tagged with the mark it is given', async () => {
  const handed = await tags(options => captureApplicationError(new Error('fixture'), { routePath: '/x', routeType: 'route', browser: 'headless' }, options));
  assert.deepEqual(handed, [{ route: '/x', routeType: 'route', browser: 'headless' }]);
});
