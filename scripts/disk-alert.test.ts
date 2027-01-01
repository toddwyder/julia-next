import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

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

function phone(t: TestContext, usable: number) {
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'disk-alert-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent: string[] = [];
  const at = (now: number, free: number) => tick({
    folder, now, disks: [{ path: '/', used: usable - free, free }],
    send: async title => { sent.push(title); return 'id'; },
  });
  return { sent, at };
}

// The server's disk on the night of 31 Dec 2026, when a fill of about an hour on a half-empty disk
// was told as "full within a day": milliseconds since the first look, and free bytes.
const FALSE_ALARM = [
  [0, 42713022464], [900034, 42712485888], [1800002, 42717769728], [2700025, 42716975104],
  [3599995, 42715824128], [4500066, 42712047616], [5400015, 42715168768], [6300053, 42724765696],
  [7200007, 42719256576], [8100068, 42718437376], [8999997, 42713436160], [9900086, 42712584192],
  [10799987, 42974998528], [11700027, 42974490624], [12600000, 42979840000], [13500018, 42964197376],
  [14399999, 42787422208], [15291296, 42730946560], [16187160, 42586918912], [17098973, 43780775936],
  [18000003, 43776708608], [18900027, 43887345664], [19785855, 43903418368], [20690886, 42779660288],
  [21591373, 41566609408],
];

test('a fast fill on a disk under 60% full sends nothing', async t => {
  const { sent, at } = phone(t, 76_870_377_472);
  for (const [now, free] of FALSE_ALARM) await at(now, free);
  assert.deepEqual(sent, []);
});

test('a steady fill is told once the disk is 60% full, and not before', async t => {
  const { sent, at } = phone(t, 100 * GB);
  for (const [hour, free] of [50, 47, 44, 41].entries()) await at(hour * HOUR, free * GB);
  assert.deepEqual(sent, []);
  await at(4 * HOUR, 38 * GB);
  await at(5 * HOUR, 35 * GB);
  assert.deepEqual(sent, ['Julia server disk may be full in 13 hours']);
});
