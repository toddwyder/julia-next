import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { HOUSEHOLD_WEB_CONFIG } from '../lib/firebase-household-config.js';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { describeReads, pacificDay, readsToday } from './firestore-usage.ts';
import { AGENT_DAILY_READS, enterHousehold, repeatTarget, testSiteBudget, watchReads, readsBilled, TEST_SITE_DAILY_READS, testSiteDoor } from './doorway.ts';
import { scratchDir } from './scratch-dir.mjs';

const HOUSEHOLD = 'julia-home-261225';
const TEST = 'julia-test-261230';
const built = (project: string | null) => async () => project;
const never = async () => { throw new Error('the build was opened'); };
const quiet = async () => {};
const LIMIT = AGENT_DAILY_READS.toLocaleString('en-US');

test('repeat work is refused on the household project, however it is named', async () => {
  for (const [target, probe] of [
    [{ project: HOUSEHOLD }, never],
    [{ config: HOUSEHOLD_WEB_CONFIG }, never],
    [{ base: 'http://localhost:3513' }, built(HOUSEHOLD)],
    [{ base: 'https://julia-next-hazel.vercel.app' }, built(HOUSEHOLD)],
    [{ base: 'http://localhost:3513', project: TEST }, built(HOUSEHOLD)],
    [{ base: 'http://localhost:3513', config: HOUSEHOLD_WEB_CONFIG }, built(TEST)],
  ] as const) {
    await assert.rejects(repeatTarget(target, probe, quiet), new RegExp(`the household's project ${HOUSEHOLD}\\. Use the emulator, or the test site's own project ${TEST}`), JSON.stringify(target));
  }
});

test('repeat work runs on the test site and the emulator', async () => {
  assert.equal(await repeatTarget({ project: TEST }, never), TEST);
  assert.equal(await repeatTarget({ config: TEST_SITE_FIREBASE_CONFIG }, never), TEST);
  assert.equal(await repeatTarget({ base: 'https://julia-test.example' }, built(TEST)), TEST);
  assert.equal(await repeatTarget({ base: 'http://localhost:3000' }, built('demo-julia')), 'demo-julia');
  assert.equal(await repeatTarget({ project: 'demo-julia-1f2e' }, never), 'demo-julia-1f2e');
});

test('repeat work is refused where the target cannot be told or is unknown', async () => {
  await assert.rejects(repeatTarget({ base: 'http://localhost:3513' }, built(null)), /cannot be told/);
  await assert.rejects(repeatTarget({}, never), /not named/);
  await assert.rejects(repeatTarget({ project: 'somewhere-else' }, never), /somewhere-else/);
  await assert.rejects(repeatTarget({ base: 'http://localhost:3000', project: TEST }, built('demo-julia')), /julia-test-261230 and demo-julia/);
});

const reading = (values: (number | Error)[]) => async () => {
  const next = values.length > 1 ? values.shift()! : values[0];
  if (next instanceof Error) throw next;
  return next;
};

/** Watches with the given readings and returns why the run was stopped, if it was. */
async function watched(values: (number | Error)[], project = HOUSEHOLD) {
  const now = () => new Date('2026-12-30T10:00:00Z');
  const stops: string[] = [];
  const reports: string[] = [];
  const end = await watchReads({ project, now, read: reading(values), report: async code => { reports.push(code); }, say: () => {}, every: 1, onStop: why => stops.push(why) });
  await sleep(60);
  end();
  return { stops, reports };
}

const RESET = 'They start again at midnight Pacific, 2026-12-31T08:00Z.';

test('a live check does not start once the limit is used, or when the reads cannot be read', async () => {
  for (const used of [AGENT_DAILY_READS, AGENT_DAILY_READS + 1]) {
    await assert.rejects(watched([used]), {
      message: `Refused: ${used.toLocaleString('en-US')} of 50,000 reads of julia-home-261225 are used today, and a run does not start once ${LIMIT} are used. ${RESET}`,
    });
  }
  await assert.rejects(watched([new Error('answered 403')]), /could not be read \(answered 403\), and repeat work does not run on a guess/);
  assert.deepEqual(await watched([AGENT_DAILY_READS - 1]), { stops: [], reports: [] });
});

test('a live check in progress stops once, at the limit', async () => {
  assert.deepEqual(await watched([100, AGENT_DAILY_READS - 1]), { stops: [], reports: [] });
  for (const used of [AGENT_DAILY_READS, AGENT_DAILY_READS + 1]) {
    assert.deepEqual(await watched([100, AGENT_DAILY_READS - 1, used]), {
      stops: [`Stopped: ${used.toLocaleString('en-US')} reads of julia-home-261225 are used today, and a run stops at ${LIMIT}. ${RESET}`],
      reports: ['over-limit'],
    });
  }
});

// backup and smoke stop by ending the process, so whatever is still to be sent then is lost.
test('a stop sends its report before it ends the run', async () => {
  for (const [values, code] of [[[100, AGENT_DAILY_READS], 'over-limit'], [[100, new Error('answered 403')], 'unread']] as const) {
    const order: string[] = [];
    const report = async (sent: string) => { await sleep(5); order.push(sent); };
    const end = await watchReads({ read: reading([...values]), report, say: () => {}, every: 1, onStop: () => order.push('exit') });
    await sleep(60);
    end();
    assert.deepEqual(order, [code, 'exit']);
  }
});

test('a live check in progress stops when the reads stay unreadable, not on one lost answer', async () => {
  const lost = new Error('timed out');
  assert.deepEqual((await watched([100, lost, lost, 100, lost, lost, 100])).stops, []);
  assert.match((await watched([100, lost])).stops.join(), /can no longer be read \(timed out\)/);
});

test('on the test site a repeating script stops itself at the limit, over all its runs', async () => {
  const folder = await mkdtemp(join(scratchDir, 'read-budget-'));
  try {
    const reports: string[] = [];
    const deps = { folder, read: async () => 500, report: async (code: string) => { reports.push(code); } };
    const first = await testSiteBudget(TEST, deps);
    await first.spend(TEST_SITE_DAILY_READS - 1000);
    // Google's number lags, so the kept count wins.
    const second = await testSiteBudget(TEST, deps);
    assert.equal(second.spent(), TEST_SITE_DAILY_READS - 500);
    await second.spend(500);
    await assert.rejects(second.spend(1), /Stopped: 25,000 reads of julia-test-261230/);
    assert.deepEqual(reports, ['over-limit']);
    await assert.rejects(testSiteBudget(TEST, { ...deps, read: async () => TEST_SITE_DAILY_READS + 1 }), /Refused to start/);
    await assert.rejects(testSiteBudget(TEST, { ...deps, read: reading([new Error('answered 500')]), report: quiet }), /could not be read/);
    await assert.rejects(testSiteBudget(HOUSEHOLD, deps), /no read budget/);
    await (await testSiteBudget('demo-julia', { ...deps, read: never })).spend(1_000_000);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('the test site leaves half its reads to a person using it, and the household keeps its own limit', async () => {
  assert.equal(TEST_SITE_DAILY_READS, 25_000);
  assert.deepEqual(await watched([AGENT_DAILY_READS - 1]), { stops: [], reports: [] });
  await assert.rejects(watched([AGENT_DAILY_READS]), /does not start/);
});

test('a run on the test site does not start without room, stops midway, and may always clean up', async () => {
  const folder = await mkdtemp(join(scratchDir, 'read-budget-'));
  try {
    const url = 'https://firestore.googleapis.com/v1/projects/julia-test-261230/databases/(default)/documents/recipes';
    const reports: string[] = [];
    const report = async (code: string) => { reports.push(code); };
    const full = testSiteDoor({ folder, report, read: async () => 24_900 });
    await assert.rejects(full.start(900), /Refused a run that needs about 900 reads: 24,900 reads of julia-test-261230/);
    assert.deepEqual(reports, ['over-limit']);

    let google = 100;
    const run = testSiteDoor({ folder: join(folder, 'midway'), report, read: async () => google, every: 0 });
    await run.start(900);
    await run.allow();
    await run.read(url, 'GET', { documents: [1, 2, 3] });
    // Somebody else's reads show up in Google's number while the run is going.
    google = 25_000;
    await assert.rejects(run.allow(), /Stopped: 25,000 reads/);
    const cleaned = await run.cleaningUp(async () => {
      await run.allow();
      await run.read(url, 'GET', {});
      return 'cleaned';
    });
    assert.equal(cleaned, 'cleaned');
    await assert.rejects(run.allow(), /Stopped/);
    // A process that only cleans up, with the day already used.
    const late = testSiteDoor({ folder, report, read: async () => 30_000 });
    await late.cleaningUp(async () => { await late.allow(); await late.read(url, 'GET', {}); });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('a request is billed by what it brings back', () => {
  assert.equal(readsBilled('x/recipes', 'GET', { documents: [1, 2] }), 2);
  assert.equal(readsBilled('x/recipes', 'GET', {}), 1);
  assert.equal(readsBilled('x/documents:runQuery', 'POST', [{ document: {} }, { document: {} }, {}]), 2);
  assert.equal(readsBilled('x/documents:runQuery', 'POST', [{}]), 1);
  assert.equal(readsBilled('x/documents:runAggregationQuery', 'POST', [{}]), 1);
  assert.equal(readsBilled('x/documents:commit', 'POST', {}), 0);
});

test('a job on the list is let in, and one that reads the database keeps to the day’s reads', async () => {
  const refusals: string[] = [];
  const report = async (code: string) => { refusals.push(code); };
  const inside = { report, say: () => {}, emulated: false };
  await assert.rejects(enterHousehold('timing' as never, inside), /Refused: timing is not on the list of jobs/);
  await assert.rejects(enterHousehold('live-check', { ...inside, read: async () => AGENT_DAILY_READS }), new RegExp(`does not start once ${LIMIT} are used`));
  assert.deepEqual(refusals, ['not-allowed', 'over-limit']);
  (await enterHousehold('keep-sync', { ...inside, read: never }))();
  (await enterHousehold('live-check', { ...inside, emulated: true, read: never }))();
});

test('the household’s own jobs are never held back by the agents’ limit', async () => {
  for (const job of ['live-site', 'backup', 'keep-sync', 'restore', 'recipe-import'] as const) {
    (await enterHousehold(job, { report: quiet, say: () => {}, emulated: false, read: never }))();
  }
});

// `pnpm smoke --test-site` enters as this job too, to ask the household's project one refusal.
test('smoke, the test site’s run too, starts when the household’s reads are over the limit', async () => {
  (await enterHousehold('smoke', { report: quiet, say: () => {}, emulated: false, read: async () => AGENT_DAILY_READS }))();
});

test('a repeating script aimed at the household is reported', async () => {
  const reports: string[] = [];
  await assert.rejects(repeatTarget({ base: 'http://localhost:3513' }, built(HOUSEHOLD), async code => { reports.push(code); }));
  assert.deepEqual(reports, ['not-allowed']);
});

const answering = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as typeof fetch;
const token = async () => 'token';

test('the day starts and ends at midnight Pacific, in winter and summer', () => {
  assert.deepEqual(pacificDay(new Date('2026-12-30T07:59:59Z')), { date: '2026-12-29', start: new Date('2026-12-29T08:00:00Z'), resets: new Date('2026-12-30T08:00:00Z') });
  assert.deepEqual(pacificDay(new Date('2027-07-01T12:00:00Z')), { date: '2027-07-01', start: new Date('2027-07-01T07:00:00Z'), resets: new Date('2027-07-02T07:00:00Z') });
  assert.equal(pacificDay(new Date('2027-03-14T12:00:00Z')).resets.toISOString(), '2027-03-15T07:00:00.000Z');
});

test("the day's reads are Google's points added up, and never a guess", async () => {
  const now = new Date('2026-12-30T10:00:00Z');
  const point = (int64Value: string) => ({ value: { int64Value } });
  const asked: string[] = [];
  const reads = await readsToday(HOUSEHOLD, { now, token, fetchImpl: (async (url: string) => {
    asked.push(url);
    return Response.json({ timeSeries: [{ points: [point('36218'), point('12')] }] });
  }) as typeof fetch });
  assert.equal(reads, 36_230);
  // The counter Google's 50,000 limit uses. The count of documents read is lower: on 30 Dec it said
  // 48,722 while this one had reached the limit.
  assert.equal(new URL(asked[0]).searchParams.get('filter'),
    'metric.type="serviceruntime.googleapis.com/quota/rate/net_usage" AND resource.labels.service="firestore.googleapis.com" AND metric.labels.quota_metric="firestore.googleapis.com/read_operations_per_project"');
  assert.equal(new URL(asked[0]).searchParams.get('interval.startTime'), '2026-12-30T08:00:00.000Z');
  assert.equal(await readsToday(HOUSEHOLD, { now, token, fetchImpl: answering({}) }), 0);
  await assert.rejects(readsToday(HOUSEHOLD, { now, token, fetchImpl: answering({}, 403) }), /answered 403/);
  await assert.rejects(readsToday(HOUSEHOLD, { now, token, fetchImpl: answering({ nextPageToken: 'more' }) }), /incomplete/);
  assert.match(describeReads(HOUSEHOLD, 36_230, now), /36,230 of 50,000 free reads used today \(72%\)\. Resets at midnight Pacific, 2026-12-31T08:00Z, in 22 h 0 min/);
});

/** Scripts with a repeat option whose target cannot be the household's, and why. */
const EXEMPT: Record<string, string> = {
  'repeat-e2e.ts': 'e2e.config.ts gives every server it starts the emulator flag.',
};
const REPEATS = /\b(rounds|runs|reloads|repeats?|iterations|loops)\s*:\s*\{\s*type\s*:|['"]--(rounds|runs|reloads|repeat|iterations|loops)['"]/;

test('a script with a rounds, runs or reloads option goes through this guard', async () => {
  const folder = import.meta.dirname;
  const unguarded: string[] = [];
  const found: string[] = [];
  for (const name of await readdir(folder, { recursive: true })) {
    if (!/\.(ts|mjs|js)$/.test(name) || /\.(test|spec)\./.test(name)) continue;
    const source = await readFile(join(folder, name), 'utf8');
    if (!REPEATS.test(source)) continue;
    found.push(name);
    if (!EXEMPT[name] && !/\brepeatTarget\(\{/.test(source)) unguarded.push(name);
  }
  assert.ok(found.includes('sync-timing.ts'), 'the check no longer finds the script that caused it');
  assert.deepEqual(unguarded, [], 'call repeatTarget from scripts/doorway.ts before any read, or say in EXEMPT why it cannot reach the household');
});
