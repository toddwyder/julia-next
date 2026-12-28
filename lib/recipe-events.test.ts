import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRecipeEvent, recordRecipeEvent, undelivered } from './recipe-events.ts';

test('only known actions, outcomes, Firebase codes and counts are accepted', () => {
  assert.deepEqual(parseRecipeEvent({ action: 'save', outcome: 'failed', code: 'unavailable' }), { action: 'save', outcome: 'failed', code: 'unavailable' });
  assert.deepEqual(parseRecipeEvent({ action: 'move', outcome: 'ok', count: 3, title: 'Coq au Vin', email: 'a@b.c' }), { action: 'move', outcome: 'ok', count: 3 });
  assert.deepEqual(parseRecipeEvent({ action: 'import', outcome: 'ok', source: 'https://kitchen.example' }), { action: 'import', outcome: 'ok' });
  for (const body of [null, 'save', {}, { action: 'delete', outcome: 'ok' }, { action: 'save', outcome: 'maybe' },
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
  // The test household's failure on production: tagged, and nothing for a builder in Sentry.
  const smoke = await recordRecipeEvent({ action: 'import', outcome: 'failed' }, { ...options, env: { ...options.env, VERCEL_ENV: 'production' } }, 'julia-smoke@julia-test.invalid');
  assert.deepEqual([smoke, axiom.at(-1).test, sentry.length], [{ axiom: { status: 'sent' } }, 'yes', 1]);
  await recordRecipeEvent({ action: 'import', outcome: 'ok' }, options, undefined, 'smoke-run-9');
  assert.equal(axiom.at(-1).run, 'smoke-run-9');
  assert.deepEqual(sentry[0].context.tags, { route: '/api/recipe-events', routeType: 'route' });
});

test('each way the shopping list can fail has its own action', () => {
  for (const action of ['shopping-add', 'shopping-tick', 'shopping-undo', 'shopping-clear', 'shopping-sync', 'shopping-offline', 'sign-out']) {
    assert.deepEqual(parseRecipeEvent({ action, outcome: 'failed', code: 'permission-denied', name: 'Milk' }), { action, outcome: 'failed', code: 'permission-denied' });
  }
});

test('an event either place refused is undelivered, so the browser keeps it', () => {
  assert.equal(undelivered({ axiom: { status: 'failed' }, sentry: { status: 'sent' } }), true);
  assert.equal(undelivered({ axiom: { status: 'sent' }, sentry: { status: 'failed' } }), true);
  assert.equal(undelivered({ axiom: { status: 'sent' }, sentry: { status: 'sent' } }), false);
  assert.equal(undelivered({ axiom: { status: 'unconfigured' } }), false);
});
