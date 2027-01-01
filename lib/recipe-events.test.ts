import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRecipeEvent, recordRecipeEvent, undelivered } from './recipe-events.ts';

test('only known actions, outcomes, Firebase codes and counts are accepted', () => {
  assert.deepEqual(parseRecipeEvent({ action: 'save', outcome: 'failed', code: 'unavailable' }), { action: 'save', outcome: 'failed', code: 'unavailable' });
  assert.deepEqual(parseRecipeEvent({ action: 'delete', outcome: 'failed', code: 'permission-denied' }), { action: 'delete', outcome: 'failed', code: 'permission-denied' });
  assert.deepEqual(parseRecipeEvent({ action: 'move', outcome: 'ok', count: 3, title: 'Coq au Vin', email: 'a@b.c' }), { action: 'move', outcome: 'ok', count: 3 });
  assert.deepEqual(parseRecipeEvent({ action: 'import', outcome: 'ok', source: 'https://kitchen.example' }), { action: 'import', outcome: 'ok' });
  for (const body of [null, 'save', {}, { action: 'rename', outcome: 'ok' }, { action: 'save', outcome: 'maybe' },
    { action: 'save', outcome: 'failed', code: 'Coq au Vin with a long free text body' }, { action: 'move', outcome: 'ok', count: -1 }, { action: 'move', outcome: 'ok', count: 1.5 }]) {
    assert.equal(parseRecipeEvent(body), null, JSON.stringify(body));
  }
});

test('a failed save goes to Axiom and Sentry; a good one goes only to Axiom', async () => {
  const axiom: any[] = [];
  const sentry: any[] = [];
  const options = {
    env: { AXIOM_TOKEN: 't', AXIOM_DATASET: 'd', NEXT_PUBLIC_SENTRY_DSN: 'fixture', VERCEL_GIT_COMMIT_SHA: 'abc123', VERCEL_ENV: 'production' },
    fetchImpl: async (_url: string, init: { body: string }) => {
      axiom.push(JSON.parse(init.body)[0]);
      return { ok: true, json: async () => ({ ingested: 1, failed: 0 }) };
    },
    sentryImpl: { init() {}, captureException: (error: unknown, context: unknown) => { sentry.push({ error, context }); return 'event-1'; }, flush: async () => true },
  };

  const ok = await recordRecipeEvent({ action: 'save', outcome: 'ok' }, options);
  assert.deepEqual(ok, { axiom: { status: 'sent' } });
  assert.equal(sentry.length, 0);

  const failed = await recordRecipeEvent({ action: 'save', outcome: 'failed', code: 'unavailable' }, options);
  assert.deepEqual(failed, { axiom: { status: 'sent' }, sentry: { status: 'sent', eventId: 'event-1' } });
  assert.deepEqual(axiom.map(({ event, action, outcome, code }) => ({ event, action, outcome, code })), [
    { event: 'julia-next.recipes', action: 'save', outcome: 'ok', code: undefined },
    { event: 'julia-next.recipes', action: 'save', outcome: 'failed', code: 'unavailable' },
  ]);
  assert.deepEqual(axiom.map(event => event.commit), ['abc123', 'abc123']);
  assert.equal('test' in axiom[0], false);
  // Anything but the production deployment is a test: tagged in Axiom, and never sent to Sentry.
  const preview = await recordRecipeEvent({ action: 'save', outcome: 'failed' }, { ...options, env: { ...options.env, VERCEL_ENV: 'preview' } });
  assert.deepEqual(preview.sentry, { status: 'test-not-sent' });
  assert.equal(axiom[2].test, 'yes');
  assert.equal(sentry.length, 1);
  assert.equal(sentry[0].error.message, 'julia-next: recipe save failed (unavailable)');
  assert.deepEqual(sentry[0].context.tags, { route: '/api/recipe-events', routeType: 'route' });
});

test('each way the shopping list can fail has its own action', () => {
  for (const action of ['shopping-add', 'shopping-tick', 'shopping-undo', 'shopping-clear', 'shopping-edit', 'shopping-remove', 'shopping-sync', 'shopping-offline', 'sign-out']) {
    assert.deepEqual(parseRecipeEvent({ action, outcome: 'failed', code: 'permission-denied', name: 'Milk' }), { action, outcome: 'failed', code: 'permission-denied' });
  }
});

test('an event either place refused is undelivered, so the browser keeps it', () => {
  assert.equal(undelivered({ axiom: { status: 'failed' }, sentry: { status: 'sent' } }), true);
  assert.equal(undelivered({ axiom: { status: 'sent' }, sentry: { status: 'failed' } }), true);
  assert.equal(undelivered({ axiom: { status: 'sent' }, sentry: { status: 'sent' } }), false);
  assert.equal(undelivered({ axiom: { status: 'unconfigured' } }), false);
});

/** What Sentry is handed for each event, with every delivery accepted. */
async function sentToSentry(events: [Parameters<typeof recordRecipeEvent>[0], userAgent?: string][]) {
  const sentry: { fingerprint: string[] }[] = [];
  const axiom: { test?: string }[] = [];
  const options = {
    env: { AXIOM_TOKEN: 't', AXIOM_DATASET: 'd', NEXT_PUBLIC_SENTRY_DSN: 'fixture', VERCEL_ENV: 'production' },
    fetchImpl: async (_url: string, init: { body: string }) => {
      axiom.push(JSON.parse(init.body)[0]);
      return { ok: true, json: async () => ({ ingested: 1, failed: 0 }) };
    },
    sentryImpl: { init() {}, captureException: (_: unknown, context: { fingerprint: string[] }) => { sentry.push(context); return 'event-1'; }, flush: async () => true },
  };
  for (const [event, userAgent] of events) await recordRecipeEvent(event, { ...options, userAgent });
  return { sentry, axiom };
}

test('each action and reason is a Sentry issue of its own, and the same one twice is one', async () => {
  const failed = (action: string, code?: string) => ({ action, outcome: 'failed' as const, ...(code ? { code } : {}) });
  const { sentry } = await sentToSentry([
    [failed('save', 'unavailable')], [failed('save', 'unavailable')], [failed('save', 'permission-denied')], [failed('delete', 'unavailable')], [failed('delete')],
  ]);
  const issues = sentry.map(context => context.fingerprint.join(' '));
  assert.equal(issues[0], issues[1]);
  assert.equal(new Set(issues).size, 4, issues.join('; '));
});

test('a headless browser’s refused wake lock is a test’s; an ordinary Chrome’s reaches Sentry', async () => {
  const headless = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36';
  const chrome = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
  const wake = { action: 'wake-lock', outcome: 'failed' as const, code: 'notallowederror' };
  const { sentry, axiom } = await sentToSentry([[wake, headless], [wake, chrome], [{ action: 'save', outcome: 'failed' }, headless]]);
  assert.deepEqual(sentry.map(context => context.fingerprint[1]), ['wake-lock', 'save']);
  assert.deepEqual(axiom.map(event => event.test), ['headless', undefined, undefined]);
});

test('the halves of one report go to Axiom in one request', async () => {
  const bodies: { kind: string }[][] = [];
  const result = await recordRecipeEvent({ action: 'shopping-timing', outcome: 'ok', timing: [{ kind: 'sent', op: 'add', made: 1 }, { kind: 'heard', op: 'add', made: 1 }] }, {
    env: { AXIOM_TOKEN: 'token', AXIOM_DATASET: 'data' },
    fetchImpl: async (_url: string, init: { body: string }) => {
      const events = JSON.parse(init.body);
      bodies.push(events);
      return { ok: true, json: async () => ({ ingested: events.length, failed: 0 }) };
    },
  });
  assert.deepEqual(bodies.map(events => events.map(event => event.kind)), [['sent', 'heard']]);
  assert.deepEqual(result, { axiom: { status: 'sent' } });
});
