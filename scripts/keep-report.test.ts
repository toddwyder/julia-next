import assert from 'node:assert/strict';
import test from 'node:test';

import { dueReport, type Reported } from './keep-report.ts';

const failed = (code: string) => ({ action: 'keep-sync', outcome: 'failed' as const, code });
const ok = { action: 'keep-sync', outcome: 'ok' as const };

test('a failure is sent at once, then hourly, and a success only when it ends one', () => {
  let reported: Reported = {};
  const send = (event: Parameters<typeof dueReport>[1], now: number) => {
    const due = dueReport(reported, event, now);
    reported = due.reported;
    return due.send;
  };
  assert.equal(send(ok, 0), false);
  assert.equal(send(failed('rejected'), 0), true);
  assert.equal(send(failed('rejected'), 60_000), false);
  assert.equal(send(failed('stale'), 60_000), true);
  assert.equal(send(failed('rejected'), 3_600_000), true);
  assert.equal(send(ok, 3_660_000), true);
  assert.equal(send(ok, 3_720_000), false);
  assert.equal(send({ action: 'keep-import', outcome: 'ok', count: 1 } as never, 0), true);
});
