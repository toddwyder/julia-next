import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Sentry from '@sentry/node';

import { emitBootEvents } from './boot-events.ts';
import { captureApplicationError } from './delivery-events.ts';

// The real Sentry client, told what its server answered.
const answers = [403, 200, 429];
const tags: unknown[] = [];
const fingerprints: unknown[] = [];
const transport = (options: Parameters<typeof Sentry.createTransport>[0]) => Sentry.createTransport(options, async request => {
  const [, item, event] = String(request.body).split('\n');
  // Where there is a release, as in CI and on Vercel, Sentry also sends sessions. Only events are answered from the list.
  if (JSON.parse(item).type !== 'event') return { statusCode: 200 };
  tags.push(JSON.parse(event).tags);
  fingerprints.push(JSON.parse(event).fingerprint);
  return { statusCode: answers.shift() };
});
const env = { NEXT_PUBLIC_SENTRY_DSN: 'http://key@localhost:9/1', VERCEL_ENV: 'production' };
const send = () => captureApplicationError(new Error('julia-next: the same report each time'), { routePath: '/api/recipe-events', routeType: 'route', fingerprint: ['one', 'kind'] }, { env });

test('an event is sent only when it is accepted, and the same one is tried again after a refusal', async () => {
  // Started as the server starts it, before any report.
  await emitBootEvents({ env, sentryImpl: { init: options => Sentry.init({ ...options, transport }) } });
  // From one line, as the route's retries are: Sentry's own de-duplication tells events apart by stack.
  const results = [];
  for (let attempt = 0; attempt < 3; attempt++) results.push(await send());
  assert.deepEqual(results.map(result => [result.status, result.httpStatus]), [['failed', 403], ['sent', undefined], ['failed', 429]]);
  assert.equal(answers.length, 0);
  assert.equal((tags[0] as { test?: string }).test, undefined);
  // What Sentry groups by leaves with the event.
  assert.deepEqual(fingerprints[0], ['one', 'kind']);
});
