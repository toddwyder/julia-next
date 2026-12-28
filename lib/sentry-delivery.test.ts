import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Sentry from '@sentry/node';

import { captureApplicationError } from './delivery-events.ts';

// The real Sentry client, told what its server answered.
const answers = [403, 200, 429];
const tags: unknown[] = [];
const transport = (options: Parameters<typeof Sentry.createTransport>[0]) => Sentry.createTransport(options, async request => {
  const lines = String(request.body).split('\n');
  tags.push(JSON.parse(lines[2]).tags);
  return { statusCode: answers.shift() };
});
const env = { NEXT_PUBLIC_SENTRY_DSN: 'http://key@localhost:9/1', NEXT_PUBLIC_FIREBASE_EMULATOR: '1' };
const send = () => captureApplicationError(new Error('julia-next: the same report each time'), { routePath: '/api/recipe-events', routeType: 'route' }, { env, transport });

test('an event is sent only when it is accepted, and the same one is tried again after a refusal', async () => {
  const refused = await send();
  assert.deepEqual([refused.status, refused.httpStatus], ['failed', 403]);
  assert.equal((await send()).status, 'sent');
  assert.equal((await send()).httpStatus, 429);
  assert.equal(answers.length, 0);
  assert.equal((tags[0] as { test: string }).test, 'emulator');
});
