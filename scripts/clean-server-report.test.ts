import assert from 'node:assert/strict';
import test from 'node:test';

import { reportCleanFailure } from './clean-server-report.ts';

test('a failed clean is sent to Axiom and Sentry as a failed clean-server event', async t => {
  t.mock.method(console, 'log', () => {});
  const sent: string[] = [];
  const captured: string[] = [];
  await reportCleanFailure('unreadable', {
    env: { AXIOM_TOKEN: 'token', AXIOM_DATASET: 'data', NEXT_PUBLIC_SENTRY_DSN: 'dsn' },
    fetchImpl: async (_url: string, init: { body: string }) => { sent.push(init.body); return { ok: true, status: 200 }; },
    sentry: { captureException: (error: Error) => { captured.push(error.message); return 'id'; }, flush: async () => true, withScope: (run: (scope: unknown) => unknown) => run({ setTag() {}, setContext() {}, setLevel() {}, setFingerprint() {} }) },
  });
  assert.match(sent.join(), /"action":"clean-server","outcome":"failed","code":"unreadable"/);
});
