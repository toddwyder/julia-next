import test from 'node:test';
import assert from 'node:assert/strict';
import { emitBootEvents } from './boot-events.ts';
import { captureApplicationError, sendAxiomEvent } from './delivery-events.ts';
test('application exception is captured and flushed, without request data', async () => {
  const calls: any[] = []; const error = Error('controlled Julia application error');
  const result = await captureApplicationError(error, { routePath: '/api/health', routeType: 'route' }, {
    env: { NEXT_PUBLIC_SENTRY_DSN: 'fixture', VERCEL_ENV: 'production' }, sentryImpl: {
      init: (value: unknown) => calls.push(value), captureException: (value: unknown, context: unknown) => { calls.push({ value, context }); return 'event-1'; }, flush: async () => true,
    },
  });
  assert.deepEqual(result, { status: 'sent', eventId: 'event-1' });
  assert.equal(calls[1].value, error); assert.equal(calls[0].sendDefaultPii, false); assert.equal(calls[0].dataCollection.userInfo, false); assert.deepEqual(calls[0].dataCollection.httpBodies, []);
  assert.deepEqual(calls[1].context.tags, { route: '/api/health', routeType: 'route' });
});
test('an Axiom event carries only the named fields, and counts only when ingestion confirms it', async () => {
  let request: any;
  const options: NonNullable<Parameters<typeof sendAxiomEvent>[3]> = { env: { AXIOM_TOKEN: 'private-token', AXIOM_DATASET: 'runner' }, fetchImpl: async (url: string, value: RequestInit) => { request = { url, value }; return { ok: true, json: async () => ({ ingested: 1, failed: 0 }) }; } };
  const send = (fields: Record<string, unknown>) => sendAxiomEvent('julia-next.delivery', ['issueId', 'stage'], fields, options);
  assert.equal((await send({ issueId: 'JUL-1', stage: 'review', prompt: 'private source', token: 'private' })).status, 'sent');
  const event = JSON.parse(request.value.body)[0];
  assert.equal(event.issueId, 'JUL-1'); assert.equal(event.stage, 'review'); assert.equal(event.prompt, undefined); assert.equal(event.token, undefined);
  options.fetchImpl = async () => ({ ok: false, status: 401 });
  assert.equal((await send({ stage: 'build' })).status, 'failed');
});
test('missing configuration and vendor failures do not masquerade as successful proof', async () => {
  assert.equal((await captureApplicationError(Error('controlled'), {}, { env: {} })).status, 'unconfigured');
  assert.equal((await sendAxiomEvent('julia-next.delivery', [], {}, { env: {} })).status, 'unconfigured');
  assert.equal((await captureApplicationError(Error('controlled'), {}, { env: { NEXT_PUBLIC_SENTRY_DSN: 'fixture', VERCEL_ENV: 'production' }, sentryImpl: { init() { throw Error('private token'); }, captureException: () => '', flush: async () => false } })).status, 'failed');
});
test('a preview or a local run sends Sentry nothing, even holding production’s address', async () => {
  for (const env of [{}, { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }]) {
    const touched: string[] = [];
    const sentryImpl = { init: () => touched.push('init'), captureException: () => { touched.push('capture'); return 'event-1'; }, flush: async () => true };
    const result = await captureApplicationError(Error('controlled'), {}, { env: { ...env, NEXT_PUBLIC_SENTRY_DSN: 'fixture' }, sentryImpl });
    assert.deepEqual(result, { status: 'test-not-sent' });
    assert.deepEqual(touched, []);
  }
});
// Sentry issue 7921867271: a proof run forced permission-denied on the emulators and reported it with
// production's address. Sentry counts every issue in `pnpm observe` and `pnpm triage`, whatever its tags.
test('an app on the emulators sends Sentry nothing, even saying it is production', async () => {
  for (const flag of [{ VERCEL_ENV: 'production' }, { VERCEL_TARGET_ENV: 'production' }]) {
    const env = { ...flag, NEXT_PUBLIC_FIREBASE_EMULATOR: '1', NEXT_PUBLIC_SENTRY_DSN: 'fixture' };
    const touched: string[] = [];
    const sentryImpl = { init: () => touched.push('init'), captureException: () => { touched.push('capture'); return 'event-1'; }, flush: async () => true };
    assert.deepEqual(await captureApplicationError(Error('controlled'), {}, { env, sentryImpl }), { status: 'test-not-sent' });
    // Readied at boot, Sentry would catch errors by itself.
    assert.equal((await emitBootEvents({ env, sentryImpl })).sentry, false);
    assert.deepEqual(touched, []);
  }
});

test("the test site's server errors go to Axiom, marked as its own, with the route and never the words", async () => {
  let sent: Record<string, unknown>[] = [];
  const result = await captureApplicationError(Error('recipe words'), { routePath: '/api/recipe-import', routeType: 'route' }, {
    env: { JULIA_SITE: 'test', VERCEL_ENV: 'preview', AXIOM_TOKEN: 'token', AXIOM_DATASET: 'set' },
    fetchImpl: async (_url: string, options: { body: string }) => {
      sent = JSON.parse(options.body);
      return Response.json({ ingested: 1, failed: 0 });
    },
  });
  assert.equal(result.status, 'sent');
  const { _time, ...event } = sent[0];
  assert.deepEqual(event, { event: 'julia-next.application-error', outcome: 'failed', action: 'route', code: '/api/recipe-import', test: 'julia-test' });
});
