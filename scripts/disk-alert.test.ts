// The disk alert's decisions, its run on disk readings and a send passed in, how it is installed, and what
// the cleaner writes down for it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { parseArgs } from './clean-server-plan.ts';
import { alertProblem, record, type Recorded } from './clean-server-record.ts';
import { cleanerProblem, decide, hoursToFull, percentFull, RUN_LOST_AFTER, type Sample } from './disk-alert-plan.ts';
import { ntfy, otherDisks, SECOND_DISK, tick, watchdog, type Deps, type Status } from './disk-alert.ts';
import { failuresSince, pacific, pendingFailures, readJson, startRun, writeJson } from './disk-state.ts';
import { appDir, COPIED, cronLine, crontab, install, outOfDate, UNIT, withWatchdog, type Crontab } from './install-disk-alert.ts';
import { homeScratchDir, scratchDir, scratchIn } from './scratch-dir.mjs';

const GB = 1024 ** 3;
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-28T06:00:00Z');

function folder(t: TestContext) {
  mkdirSync(scratchDir, { recursive: true });
  const made = mkdtempSync(join(scratchDir, 'disk-alert-'));
  t.after(() => rmSync(made, { recursive: true, force: true }));
  return made;
}

test('a time is said in Pacific', () => {
  assert.equal(pacific(NOW), '2026-12-27 22:00 PST');
});

test('percent full is counted as df counts it', () => {
  assert.equal(percentFull({ used: 70, free: 30 }), 70);
  assert.equal(percentFull({ used: 695, free: 305 }), 70);
});

/** Free space in GB at hours before now. */
const samples = (...points: [hoursAgo: number, freeGb: number][]): Sample[] => points.map(([hours, free]) => ({ at: NOW - hours * HOUR, free: free * GB }));

test('time to full comes from the rate of the last hours', () => {
  assert.equal(hoursToFull(samples([2, 30], [1, 25], [0, 20]), NOW), 4);
  assert.equal(hoursToFull(samples([0, 20]), NOW), undefined);
  assert.equal(hoursToFull(samples([0.5, 30], [0, 20]), NOW), undefined, 'under an hour is no rate');
  assert.equal(hoursToFull(samples([2, 20], [0, 20]), NOW), undefined, 'not filling');
  assert.equal(hoursToFull(samples([2, 20.5], [0, 20]), NOW), undefined, 'under a GB is noise');
  assert.equal(hoursToFull(samples([9, 90], [0, 20]), NOW), undefined, 'too long ago');
  assert.equal(hoursToFull(samples([3, 60], [2, 10], [1, 50], [0, 49]), NOW), 49, 'cleaning starts the rate again');
});

test('each level is told once, only the highest of those newly passed, and again after it clears', () => {
  const reading = (percent: number) => ({ percent, free: 10 * GB });
  assert.deepEqual(decide(reading(69), []), { send: [], told: [] });
  const first = decide(reading(70), []);
  assert.deepEqual(first.send.map(alert => [alert.key, alert.covers]), [['level-70', ['level-70']]]);
  assert.match(first.send[0].title, /70% full/);
  const jumped = decide(reading(92), []);
  assert.deepEqual(jumped.send.map(alert => [alert.key, alert.covers]), [['level-90', ['level-70', 'level-80', 'level-90']]]);
  assert.deepEqual(decide(reading(92), jumped.send[0].covers).send, []);
  assert.deepEqual(decide(reading(68), ['level-70']).told, ['level-70'], 'just under is still told');
  assert.deepEqual(decide(reading(67), ['level-70']).told, []);
  assert.deepEqual(decide(reading(81), ['level-70']).send.map(alert => alert.key), ['level-80']);
});

test('full within 24 hours is told once, and again only after it was well clear', () => {
  const reading = (hours?: number) => ({ percent: 40, free: 30 * GB, hours });
  assert.deepEqual(decide(reading(24), []).send, []);
  assert.deepEqual(decide(reading(23), []).send.map(alert => alert.key), ['full-soon']);
  assert.deepEqual(decide(reading(10), ['full-soon']).send, []);
  assert.deepEqual(decide(reading(30), ['full-soon']).told, ['full-soon']);
  assert.deepEqual(decide(reading(40), ['full-soon']).told, []);
  assert.deepEqual(decide(reading(undefined), ['full-soon']).told, []);
});

test('a clean that failed or was killed is told', () => {
  const run = { startedAt: NOW - 3 * HOUR, mode: 'apply' };
  assert.equal(cleanerProblem(undefined, NOW), undefined);
  assert.match(cleanerProblem(undefined, NOW, NOW - 8 * 24 * HOUR)!, /over 7 days/);
  assert.match(cleanerProblem({ ...run, startedAt: NOW - 8 * 24 * HOUR, finishedAt: NOW - 8 * 24 * HOUR, exit: 0 }, NOW)!, /over 7 days/);
  assert.equal(cleanerProblem({ ...run, finishedAt: NOW, exit: 0 }, NOW), undefined);
  assert.equal(cleanerProblem({ ...run, finishedAt: NOW, exit: 1 }, NOW), undefined, 'something waiting for a person is not a failure');
  assert.deepEqual(decide({ percent: 1, free: GB, cleaner: 'stopped' }, []).send.map(alert => alert.key), ['cleaner']);
  assert.deepEqual(decide({ percent: 1, free: GB, cleaner: 'stopped' }, ['cleaner']).send, []);
  assert.deepEqual(decide({ percent: 1, free: GB }, ['cleaner']).told, []);
  assert.deepEqual(decide({ percent: 1, free: GB, cleaner: 'stopped', failures: ['no gh'] }, ['cleaner']).send.map(alert => alert.key), ['failed']);
});

/** Records a clean as `--apply` does, ending with `error` if one is given. */
const cleanedAt = (state: string, at: number, error?: string) => {
  const exit = error === undefined ? 0 : 2;
  record({ folder: state, mode: 'apply', head: 'abc', now: () => at, free: () => 0 }, () => ({ ...empty, exit, failed: error === undefined ? [] : [error] }));
};

test('a failed clean is kept until the phone has it, whatever runs after it', async t => {
  const a = alert(t);
  cleanedAt(a.state, NOW, 'prune failed');
  cleanedAt(a.state, NOW + 1000);
  const failed = await a.at(10, 0.25, 'ntfy answered 503');
  assert.equal(failed.sendProblem, 'ntfy answered 503');
  await a.at(10);
  assert.equal(a.sent.length, 1);
  assert.match(a.sent[0], /cleaner failed \| .*prune failed/);
  await a.at(10);
  assert.equal(a.sent.length, 1, 'told once');
  cleanedAt(a.state, NOW + HOUR, 'no gh');
  cleanedAt(a.state, NOW + HOUR + 1, 'no disk');
  await a.at(10, 6);
  assert.match(a.sent[1], /no disk \(2 cleans failed\)/, 'a later failure is told though one was told before');
});

test('one outage is one message for a while, and every failure stays in the log', async t => {
  const a = alert(t);
  for (let merge = 0; merge < 3; merge++) {
    cleanedAt(a.state, NOW + merge, 'GitHub could not be asked (HTTP 503)');
    await a.at(10, 1);
  }
  assert.equal(a.sent.length, 1);
  assert.equal(failuresSince(a.state, 0, NOW, RUN_LOST_AFTER).length, 3);
  assert.equal(a.events().match(/alert-sent/g)!.length, 1);
  await a.at(10, 4);
  assert.equal(a.sent.length, 2, 'those held back are told once the quiet time is over');
  assert.match(a.sent[1], /2 cleans failed/);
});

test('pnpm observe still shows a killed clean after the phone was told, and a message that could not be sent', async t => {
  const state = folder(t);
  const now = Date.now();
  startRun(state, now - 5 * HOUR);
  const disk = () => ({ used: 1, free: 99 });
  await tick({ folder: state, now: () => now, disk, send: async () => 'id' });
  const after = failuresSince(state, now - HOUR, now, RUN_LOST_AFTER);
  assert.deepEqual(after.map(failure => failure.error), ['it started and never finished']);
  await tick({ folder: state, now: () => now + 1, disk: () => ({ used: 75, free: 25 }), send: async () => { throw new Error('ntfy answered 429'); } });
  await watchdog({ folder: state, now: () => now + 2 * HOUR, send: async () => 'id' });
  await watchdog({ folder: state, now: () => now + 2 * HOUR, send: async () => { throw new Error('down'); } });
  const env = { PATH: '/nonexistent', HOME: folder(t), JULIA_DISK_STATE: state } as unknown as NodeJS.ProcessEnv;
  const ran = spawnSync(process.execPath, [join(import.meta.dirname, 'observe.ts'), '--since', '1h', '--fail-on-errors'], { env, encoding: 'utf8' });
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /never finished/);
  assert.match(ran.stdout, /could not be sent: ntfy answered 429/);
  assert.match(ran.stdout, /alert has stopped" could not be sent: down/);
});

test('a killed clean is dated when it is found, whoever looks first', t => {
  const state = folder(t);
  startRun(state, NOW - 5 * HOUR);
  assert.equal(failuresSince(state, NOW - HOUR, NOW, RUN_LOST_AFTER).length, 1);
  assert.equal(failuresSince(state, NOW - HOUR, NOW + 1, RUN_LOST_AFTER).length, 1, 'written down once');
});

test('a clean that was killed is told though a later one ends well', async t => {
  const a = alert(t);
  startRun(a.state, NOW - 3 * HOUR);
  startRun(a.state, NOW);
  cleanedAt(a.state, NOW);
  await a.at(10);
  assert.equal(a.sent.length, 1);
  assert.match(a.sent[0], /never finished/);
  assert.doesNotMatch(a.sent[0], /2 cleans/, 'one still running is not a failure');
});

test('the second disk is told under its own path, apart from the first', async t => {
  const a = alert(t);
  let second = 50;
  const others = [{ path: '/srv/agent', disk: () => ({ used: second * GB, free: (100 - second) * GB }) }];
  const look = () => tick({ ...a.deps, disk: () => ({ used: 75 * GB, free: 25 * GB }), others });
  await look();
  second = 85;
  const status = await look();
  await look();
  assert.deepEqual(a.sent.map(line => line.split(' | ')[0]), ['Julia server disk is 75% full', 'Julia server disk /srv/agent is 85% full']);
  assert.deepEqual(status.others, [{ path: '/srv/agent', percentFull: 85, freeGB: 15 }]);
  assert.deepEqual(status.told, ['level-70', '/srv/agent:level-70', '/srv/agent:level-80']);
  assert.deepEqual(otherDisks([a.state, join(a.state, 'absent')]).map(disk => disk.path), [a.state]);
  assert.deepEqual(SECOND_DISK, ['/srv/agent', '/srv/agent/work']);
});

/** A run of the alert on a disk that is `percent` full, keeping what it sends. */
function alert(t: TestContext) {
  const state = folder(t);
  const sent: string[] = [];
  let percent = 50;
  let fail: string | undefined;
  let now = NOW;
  const deps: Deps = {
    folder: state,
    disk: () => ({ used: percent * GB, free: (100 - percent) * GB }),
    now: () => now,
    send: async (title, message) => {
      if (fail) throw new Error(fail);
      sent.push(`${title} | ${message}`);
      return 'id 1';
    },
  };
  const at = async (full: number, hoursLater = 0.25, refuse?: string) => {
    percent = full;
    fail = refuse;
    now += hoursLater * HOUR;
    return tick(deps);
  };
  const events = () => readFileSync(join(state, 'events.log'), 'utf8');
  return { state, sent, at, events, deps };
}

test('the alert writes what it saw, tells a passed level once, and logs it', async t => {
  const a = alert(t);
  const quiet = await a.at(50);
  assert.deepEqual([quiet.percentFull, quiet.freeGB, a.sent.length], [50, 50, 0]);
  await a.at(75);
  await a.at(75);
  assert.equal(a.sent.length, 1);
  assert.match(a.sent[0], /^Julia server disk is 75% full \| It passed 70%/);
  assert.match(a.events(), /PST alert-sent "Julia server disk is 75% full" id 1/);
  const status = readJson<{ percentFull: number; checkedAt: string; lastSent: string }>(join(a.state, 'status.json'))!;
  assert.equal(status.percentFull, 75);
  assert.match(status.checkedAt, /PST$/);
  assert.match(status.lastSent, /75% full/);
});

test('a send that fails is said, and tried again', async t => {
  const a = alert(t);
  const failed = await a.at(85, 0.25, 'ntfy answered 429');
  assert.equal(failed.sendProblem, 'ntfy answered 429');
  assert.deepEqual(failed.told, []);
  assert.match(a.events(), /alert-send-failed ".*": ntfy answered 429/);
  const sent = await a.at(85);
  assert.equal(a.sent.length, 1);
  assert.equal(sent.sendProblem, undefined);
});

test('filling fast is told before any level, and a test says it is one', async t => {
  const a = alert(t);
  await a.at(20);
  await a.at(40, 1);
  assert.equal(a.sent.length, 1);
  assert.match(a.sent[0], /may be full in 3 hours/);
  cleanedAt(a.state, NOW, 'no gh');
  await tick({ ...a.deps, test: true });
  assert.match(a.sent[1], /^TEST, ignore: Julia server cleaner failed \| A disk clean did not work: no gh/);
});

test('without a topic to send to, the send fails out loud', async t => {
  await assert.rejects(ntfy(join(folder(t), 'none.json'))('a', 'b'), /no ntfy server and topic/);
});

test('a message ntfy gives no id for is not sent, and is tried again', async t => {
  const answers = ['{}', '{"id":""}', 'gone', '{"id":"abc"}'];
  let asked = 0;
  const server = createServer((request, response) => {
    request.resume();
    response.end(answers[asked++]);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const config = join(folder(t), 'ntfy.json');
  writeJson(config, { server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, topic: 'x' });
  const a = alert(t);
  const deps = { ...a.deps, disk: () => ({ used: 75, free: 25 }), send: ntfy(config) };
  for (const problem of [/no message id/, /no message id/, /no JSON/]) {
    const failed = await tick(deps);
    assert.match(failed.sendProblem!, problem);
    assert.deepEqual(failed.told, []);
  }
  const sent = await tick(deps);
  assert.deepEqual(sent.told, ['level-70']);
  assert.match(a.events(), /alert-sent .* ntfy id abc/);
});

test('the watchdog tells the phone once when the alert has stopped, at the second look', async t => {
  const state = folder(t);
  const sent: string[] = [];
  let fail = false;
  let now = NOW;
  const look = () => watchdog({ folder: state, now: () => now, send: async title => { if (fail) throw new Error('down'); sent.push(title); return 'id'; } });
  const status = (minutesAgo: number) => writeJson(join(state, 'status.json'), { checkedAtMs: now - minutesAgo * 60_000, checkedAt: 'then' });
  status(44);
  assert.equal(await look(), 'fine');
  status(46);
  assert.equal(await look(), 'stale');
  fail = true;
  assert.equal(await look(), 'send-failed');
  fail = false;
  assert.equal(await look(), 'told');
  assert.equal(await look(), 'told');
  assert.deepEqual(sent, ['Julia server disk alert has stopped']);
  status(0);
  assert.equal(await look(), 'fine');
  now += HOUR;
  assert.equal(await look(), 'stale');
  assert.match(readFileSync(join(state, 'events.log'), 'utf8'), /alert-send-failed .*down[\s\S]*alert-sent "Julia server disk alert has stopped"/);
});

test('a clean that could not start is written down, and the alert tells it', async t => {
  const state = folder(t);
  // No PATH, so nothing this starts can run git: it fails before anything is listed.
  const env = { PATH: '/nonexistent', HOME: folder(t), JULIA_DISK_STATE: state } as unknown as NodeJS.ProcessEnv;
  const ran = spawnSync(process.execPath, [join(import.meta.dirname, 'clean-server.ts'), '--apply', '--after-merge'], { env, encoding: 'utf8' });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(readFileSync(join(state, 'events.log'), 'utf8'), /clean-failed: did not start: .*git/);
  assert.match(pendingFailures(state, Date.now(), HOUR)[0].error, /did not start/);
});

test('an answer cut short is a failed send, said and tried again', async t => {
  let cut = true;
  const server = createServer((request, response) => {
    request.resume();
    if (!cut) return void response.end('{"id":"abc"}');
    response.writeHead(200, { 'Content-Length': 99 });
    response.write('{"id":', () => setTimeout(() => response.destroy(), 25));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = join(folder(t), 'ntfy.json');
  writeJson(config, { server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, topic: 'synthetic-topic' });
  const a = alert(t);
  const deps = { ...a.deps, disk: () => ({ used: 75, free: 25 }), send: ntfy(config) };
  const late = new Promise<'pending'>(done => setTimeout(done, 3000, 'pending').unref());
  const failed = await Promise.race([tick(deps), late]);
  assert.notEqual(failed, 'pending');
  assert.match((failed as Status).sendProblem!, /cut short/);
  assert.match(a.events(), /alert-send-failed .*cut short/);
  cut = false;
  assert.deepEqual((await tick(deps)).told, ['level-70']);
});

test('the topic said back as the message id is not logged, and is not a send', async t => {
  const topic = 'syntheticPrivateTopic';
  let answer = '';
  const server = createServer((request, response) => {
    request.resume();
    response.end(JSON.stringify({ id: answer || request.url!.slice(1) }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const config = join(folder(t), 'ntfy.json');
  writeJson(config, { server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, topic });
  const a = alert(t);
  const deps = { ...a.deps, disk: () => ({ used: 75, free: 25 }), send: ntfy(config) };
  for (const echoed of ['', `x${topic}`, topic.slice(0, 12), `/${topic}`, 'a b']) {
    answer = echoed;
    assert.deepEqual((await tick(deps)).told, [], echoed);
  }
  assert.doesNotMatch(a.events(), /synthetic|PrivateTopic/);
});

test('pnpm observe shows a failed clean, and --fail-on-errors ends 1 for it', t => {
  const state = folder(t);
  // With no PATH production cannot be read, which ends 2 unless a failed clean is found.
  const env = { PATH: '/nonexistent', HOME: folder(t), JULIA_DISK_STATE: state } as unknown as NodeJS.ProcessEnv;
  const observe = () => spawnSync(process.execPath, [join(import.meta.dirname, 'observe.ts'), '--since', '1h', '--fail-on-errors'], { env, encoding: 'utf8' });
  cleanedAt(state, Date.now() - 2 * HOUR, 'too long ago');
  const quiet = observe();
  assert.equal(quiet.status, 2, quiet.stdout + quiet.stderr);
  assert.doesNotMatch(quiet.stdout, /Server cleaner/);
  cleanedAt(state, Date.now(), 'prune failed');
  cleanedAt(state, Date.now());
  const loud = observe();
  assert.equal(loud.status, 1, loud.stdout + loud.stderr);
  assert.match(loud.stdout, /Server cleaner: 1 failure\(s\) in the last 1h\n.*prune failed/);
});

/** A crontab kept in a variable. */
function table(start = '') {
  let text = start;
  const crontab: Crontab = { read: () => text, write: next => { text = next; } };
  return { crontab, text: () => text };
}

test('the watchdog is one crontab line, and the other lines stay as they are', t => {
  const home = folder(t);
  const theirs = '# mine\n*/5 * * * * cd /x && uptime\n';
  const line = cronLine(home, '/n');
  assert.match(line, /disk-alert\.ts --watchdog/);
  assert.equal(withWatchdog(theirs, line), `${theirs}${line}\n`);
  assert.equal(withWatchdog(withWatchdog(theirs, line), line), `${theirs}${line}\n`);
  assert.equal(withWatchdog('', line), `${line}\n`);
  const unreadable: Crontab = { read: () => { throw new Error('crontab: permission denied'); }, write: () => assert.fail('wrote over a crontab it could not read') };
  assert.throws(() => install({ home, source: import.meta.dirname, node: '/n', systemctl: () => {}, crontab: unreadable }), /permission denied/);
});

test('a crontab that cannot be read is an error, and only none at all is empty', t => {
  const bin = folder(t);
  const says = (message: string) => writeFileSync(join(bin, 'crontab'), `#!/bin/sh\necho '${message}' >&2\nexit 1\n`, { mode: 0o755 });
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = bin;
  says('no crontab for ubuntu');
  assert.equal(crontab.read(), '');
  says('permission denied');
  assert.throws(() => crontab.read(), /permission denied/);
});

test('installing writes a timer every 15 minutes and the script it runs, and again only what changed', t => {
  const home = folder(t);
  const calls: string[] = [];
  const cron = table('@daily theirs\n');
  const options = { home, source: import.meta.dirname, node: '/usr/local/bin/node', systemctl: (...args: string[]) => { calls.push(args.join(' ')); }, crontab: cron.crontab };
  const written = install(options);
  assert.equal(written.length, COPIED.length + 4);
  assert.equal(cron.text(), `@daily theirs\n${cronLine(home, options.node)}\n`);
  assert.deepEqual(calls, ['daemon-reload', `enable --now ${UNIT}.timer`]);
  const unit = (name: string) => readFileSync(join(home, '.config', 'systemd', 'user', name), 'utf8');
  assert.match(unit(`${UNIT}.timer`), /OnCalendar=\*:0\/15\nPersistent=true/);
  assert.match(unit(`${UNIT}.service`), /ExecStart=\/usr\/local\/bin\/node %h\/\.local\/share\/julia-disk-alert\/disk-alert\.ts/);
  assert.deepEqual(install(options), []);
  assert.deepEqual(outOfDate(options), []);
  writeFileSync(join(appDir(home), 'disk-alert.ts'), 'old');
  assert.deepEqual(install(options), [join(appDir(home), 'disk-alert.ts')]);
});

const empty: Recorded = { targets: [], needsHuman: [], fresh: [], unreadable: [], refused: [], removed: [], failed: [], exit: 0 };

test('a clean is written down: what went, what stayed and why, and the bytes freed', t => {
  const state = folder(t);
  let free = 10 * GB;
  record({ folder: state, mode: 'apply', head: 'abc', now: () => NOW, free: () => free }, () => {
    free += GB;
    return {
      ...empty, exit: 1,
      removed: [{ path: '/tmp/julia-old', bytes: 1, age: '2d old', why: 'temp' }],
      refused: ['/w/node_modules: kept, PR #9 is open'],
      needsHuman: ['/w/x: not removed, a process is using it'],
    };
  });
  const events = readFileSync(join(state, 'events.log'), 'utf8');
  for (const line of [
    'clean-started mode=apply head=abc', 'removed /tmp/julia-old (temp)', 'kept /w/node_modules: kept, PR #9 is open',
    'kept /w/x: not removed, a process is using it', `clean-finished exit=1 removed=1 kept=2 freed-bytes=${GB}`,
  ]) assert.ok(events.includes(`PST ${line}\n`), line);
  assert.equal(readJson<{ freedBytes: number }>(join(state, 'cleaner.json'))!.freedBytes, GB);
});

test('a clean that throws, or cannot read something, is written down as failed', t => {
  const state = folder(t);
  const run = { folder: state, mode: 'apply', head: 'abc', now: () => NOW, free: () => 0 };
  assert.throws(() => record(run, () => { throw new Error('gh is not there'); }), /gh is not there/);
  const failed = readJson<{ exit: number; error: string; startedAt: number; finishedAt: number; mode: string }>(join(state, 'cleaner.json'))!;
  assert.equal(failed.error, 'gh is not there');
  assert.deepEqual(pendingFailures(state, NOW, HOUR).map(failure => failure.error), ['gh is not there']);
  assert.match(readFileSync(join(state, 'events.log'), 'utf8'), /clean-failed: gh is not there/);
  record(run, () => ({ ...empty, exit: 2, unreadable: ['worktrees: broken'] }));
  assert.deepEqual(pendingFailures(state, NOW, HOUR).map(failure => failure.error).sort(), ['could not read worktrees: broken', 'gh is not there']);
});

test('the check says when the disk alert has stopped, cannot send, or is an old copy', t => {
  const state = folder(t);
  const problem = (old: string[] = []) => alertProblem(state, NOW, () => old);
  assert.match(problem()!, /never run/);
  writeJson(join(state, 'status.json'), { checkedAtMs: NOW - 46 * 60_000, checkedAt: 'then' });
  assert.match(problem()!, /not run since then/);
  writeJson(join(state, 'status.json'), { checkedAtMs: NOW, sendProblem: 'ntfy timed out' });
  assert.match(problem()!, /could not send/);
  writeJson(join(state, 'status.json'), { checkedAtMs: NOW });
  assert.match(problem(['/x/disk-alert.ts'])!, /differs/);
  assert.equal(problem(), undefined);
});

test('after a merge is --apply with --after-merge, and nothing else is', () => {
  assert.equal(parseArgs(['--apply', '--after-merge']), 'after-merge');
  assert.throws(() => parseArgs(['--after-merge']), /usage/);
});

test('scratch goes on the second disk where it can be written, else in the home folder', t => {
  const work = folder(t);
  assert.equal(scratchIn(work), join(work, 'julia-scratch'));
  assert.equal(scratchIn(join(work, 'absent')), homeScratchDir);
});
