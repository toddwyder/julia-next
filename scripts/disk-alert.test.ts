import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { tick } from './disk-alert.ts';
import { writeJson } from './disk-state.ts';
import { scratchDir } from './scratch-dir.mjs';

const GB = 1024 ** 3;
const HOUR = 3_600_000;

test('the phone is told once of each level, of a disk nearly full within a day, and of a failed clean', async t => {
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'disk-alert-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent: string[] = [];
  const at = (hours: number, free: number) => tick({
    folder, now: hours * HOUR, disks: [{ path: '/', used: (100 - free) * GB, free: free * GB }],
    send: async title => { sent.push(title); return 'id'; },
  });
  await at(0, 40);
  assert.deepEqual(sent, []);
  await at(2, 28);
  assert.deepEqual(sent.splice(0), ['Julia server disk is 72% full', 'Julia server disk may be full in 5 hours']);
  await at(3, 27);
  assert.deepEqual(sent, []);
  writeJson(join(folder, 'cleaner.json'), { startedAt: 1, finishedAt: 2, mode: 'after-merge', exit: 2, error: 'GitHub could not be asked' });
  await at(4, 9);
  await at(4.25, 9);
  assert.deepEqual(sent, ['Julia server disk is 91% full', 'Julia server cleaner failed']);
});
