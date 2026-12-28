// Looks at how full `/` and the second disk are and tells Todd's phone, on its own: a systemd user timer runs it every
// 15 minutes, so nothing depends on an agent being there. `pnpm install-disk-alert` sets that up.
//
// It tells him when `/`, `/srv/agent` or `/srv/agent/work` passes 70, 80 and 90% full, when at the
// rate of the last 6 hours it would be full within 24, when a `pnpm clean-server --apply` failed, and
// when none has run for 7 days. A disk's trouble is sent once, and again only after it has passed and
// come back; a failed clean is kept until it has been sent. A send that fails is tried again next time.
//
// What it saw is in `status.json` and what it did in `events.log`, both in `~/.local/state/julia-disk`.
// Messages go through the ntfy topic this server already alerts his phone on, named in
// ~/.config/julia-runner/ntfy.json (NTFY_CONFIG). The topic is a secret and is never printed.
//
// To try it without touching the real state: JULIA_DISK_STATE=<folder> JULIA_DISK_LEVELS=20
// JULIA_DISK_TEST=1 node scripts/disk-alert.ts. JULIA_DISK_TEST marks the message as a test.
import { existsSync, rmSync, statfsSync } from 'node:fs';
import { request as plain } from 'node:http';
import { request as secure } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { cleanerProblem, decide, hoursToFull, KEEP_SAMPLES, LEVELS, percentFull, RUN_LOST_AFTER, type Alert, type Sample } from './disk-alert-plan.ts';
import { logEvent, noteFailure, pacific, pendingFailures, readJson, stateDir, writeJson, type CleanerRun } from './disk-state.ts';

export type Deps = {
  folder: string;
  disk: () => { used: number; free: number };
  /** Disks besides `/`, each told under its own path. */
  others?: { path: string; disk: () => { used: number; free: number } }[];
  now: () => number;
  send: (title: string, message: string) => Promise<string>;
  levels?: number[];
  test?: boolean;
};

export type Status = {
  checkedAt: string; checkedAtMs: number; percentFull: number; freeGB: number; hoursToFull: number | null;
  told: string[]; lastSent?: string; sendProblem?: string; lastClean?: CleanerRun;
  others: { path: string; percentFull: number; freeGB: number }[];
};

type Memory = { since: number; samples: Sample[]; told: string[]; lastSent?: string; others?: Record<string, Sample[]>; failureToldAt?: number };

export async function tick({ folder, disk, others = [], now, send, levels = LEVELS, test }: Deps): Promise<Status> {
  const at = now();
  const { used, free } = disk();
  const memory = readJson<Memory>(join(folder, 'alert-memory.json'));
  const samples = [...(memory?.samples ?? []).filter(sample => sample.at > at - KEEP_SAMPLES), { at, free }];
  const clean = readJson<CleanerRun>(join(folder, 'cleaner.json'));
  const percent = percentFull({ used, free });
  const since = memory?.since ?? at;
  const hours = hoursToFull(samples, at);
  const failures = pendingFailures(folder, at, RUN_LOST_AFTER);
  // What is told of `/` and the cleaner is kept as it is; another disk's keys start with its path.
  const before = memory?.told ?? [];
  const decided = decide({ percent, free, hours, cleaner: cleanerProblem(clean, at, since), failures: failures.map(failure => failure.error), sinceFailureTold: memory?.failureToldAt === undefined ? undefined : at - memory.failureToldAt }, before.filter(key => !key.startsWith('/')), levels);
  let { told } = decided;
  const sending: (Alert & { covers: string[] })[] = [...decided.send];
  const otherSamples: Record<string, Sample[]> = {};
  const otherDisks = others.map(other => {
    const reading = other.disk();
    const kept = [...(memory?.others?.[other.path] ?? []).filter(sample => sample.at > at - KEEP_SAMPLES), { at, free: reading.free }];
    otherSamples[other.path] = kept;
    const prefix = `${other.path}:`;
    const its = decide({ percent: percentFull(reading), free: reading.free, hours: hoursToFull(kept, at), disk: other.path },
      before.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)), levels);
    told.push(...its.told.map(key => prefix + key));
    sending.push(...its.send.map(alert => ({ ...alert, covers: alert.covers.map(key => prefix + key) })));
    return { path: other.path, percentFull: percentFull(reading), freeGB: Number((reading.free / 1024 ** 3).toFixed(1)) };
  });
  let lastSent = memory?.lastSent;
  let sendProblem: string | undefined;
  let failureToldAt = memory?.failureToldAt;
  for (const { key, covers, title, message } of sending) {
    const marked = test ? `TEST, ignore: ${title}` : title;
    try {
      const id = await send(marked, message);
      told = [...told, ...covers];
      lastSent = `${pacific(at)}: ${marked}`;
      logEvent(folder, `alert-sent "${marked}" ${id}`, at);
      // Only now, so that a failure the phone has not heard of stays.
      if (key === 'failed') {
        failureToldAt = at;
        for (const failure of failures) rmSync(failure.file, { force: true });
      }
    } catch (error) {
      sendProblem = (error as Error).message;
      logEvent(folder, `alert-send-failed "${marked}": ${sendProblem}`, at);
      noteFailure(folder, at, `the phone alert "${marked}" could not be sent: ${sendProblem}`);
    }
  }
  writeJson(join(folder, 'alert-memory.json'), { since, samples, told, lastSent, others: otherSamples, failureToldAt } satisfies Memory);
  const status: Status = {
    checkedAt: pacific(at), checkedAtMs: at, percentFull: percent, freeGB: Number((free / 1024 ** 3).toFixed(1)),
    hoursToFull: hours === undefined ? null : Number(hours.toFixed(1)), told, lastSent, sendProblem, lastClean: clean, others: otherDisks,
  };
  writeJson(join(folder, 'status.json'), status);
  return status;
}

/** The timer runs every 15 minutes, so this long without a status means it has stopped. */
export const STOPPED_AFTER = 45 * 60_000;

/**
 * Run by cron, which does not depend on the systemd timer: tells the phone when the alert has not
 * written its status for 45 minutes, two looks in a row so that a restart of the server is not one.
 */
export async function watchdog({ folder, now, send }: Pick<Deps, 'folder' | 'now' | 'send'>): Promise<'fine' | 'stale' | 'told' | 'send-failed'> {
  const at = now();
  const file = join(folder, 'watchdog.json');
  const status = readJson<Status>(join(folder, 'status.json'));
  if (status && at - status.checkedAtMs <= STOPPED_AFTER) {
    writeJson(file, {});
    return 'fine';
  }
  const memory = readJson<{ stale?: boolean; told?: boolean }>(file);
  if (memory?.told) return 'told';
  if (!memory?.stale) {
    writeJson(file, { stale: true });
    return 'stale';
  }
  const title = 'Julia server disk alert has stopped';
  try {
    const id = await send(title, `It has not checked the disk since ${status?.checkedAt ?? 'it was installed'}. \`pnpm install-disk-alert\` starts it again.`);
    writeJson(file, { stale: true, told: true });
    logEvent(folder, `alert-sent "${title}" ${id}`, at);
    return 'told';
  } catch (error) {
    logEvent(folder, `alert-send-failed "${title}": ${(error as Error).message}`, at);
    noteFailure(folder, at, `the phone alert "${title}" could not be sent: ${(error as Error).message}`);
    return 'send-failed';
  }
}

const usage = (path: string) => () => {
  const fs = statfsSync(path);
  return { used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize };
};

/** The second disk, and Julia's share of it, which has a limit of its own and fills first. */
export const SECOND_DISK = ['/srv/agent', '/srv/agent/work'];

export const otherDisks = (paths = SECOND_DISK) => paths.filter(path => existsSync(path)).map(path => ({ path, disk: usage(path) }));

/** Over IPv4: ntfy rate-limits this server's shared IPv6 range. */
export function ntfy(config: string): Deps['send'] {
  return async (title, message) => {
    const { server, topic } = readJson<{ server: string; topic: string }>(config) ?? {};
    if (!server || !topic) throw new Error(`no ntfy server and topic in ${config}`);
    const url = new URL(encodeURIComponent(topic), server.endsWith('/') ? server : `${server}/`);
    return new Promise((resolve, reject) => {
      const request = url.protocol === 'http:' ? plain : secure;
      const sending = request(url, { method: 'POST', family: 4, timeout: 30_000, headers: { Title: title, Priority: 'high', Tags: 'floppy_disk' } }, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        // A connection lost part way through an answer ends neither the request nor the answer.
        const cut = () => reject(new Error('ntfy answer was cut short'));
        response.on('error', cut);
        response.on('end', () => {
          if (response.statusCode !== 200) return reject(new Error(`ntfy answered ${response.statusCode}`));
          try {
            const { id } = JSON.parse(body) as { id?: unknown };
            // Only a message id shows that ntfy took it. It is written to the log, so nothing that
            // could be the topic said back is one.
            if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(id) || id.includes(topic) || topic.includes(id)) return reject(new Error('ntfy answered with no message id'));
            resolve(`ntfy id ${id}`);
          } catch {
            reject(new Error('ntfy answered with no JSON'));
          }
        });
      });
      sending.on('timeout', () => sending.destroy(new Error('ntfy timed out')));
      sending.on('error', error => reject(new Error(error.message.replaceAll(topic, '<topic>'))));
      sending.end(message);
    });
  };
}

if (import.meta.main && process.argv.includes('--watchdog')) {
  const found = await watchdog({ folder: stateDir(), now: Date.now, send: ntfy(process.env.NTFY_CONFIG || join(homedir(), '.config', 'julia-runner', 'ntfy.json')) });
  console.log(`disk alert: ${found}`);
  process.exitCode = found === 'send-failed' ? 1 : 0;
} else if (import.meta.main) {
  const levels = process.env.JULIA_DISK_LEVELS?.split(',').map(Number);
  const status = await tick({
    folder: stateDir(),
    disk: usage('/'),
    others: otherDisks(),
    now: Date.now,
    send: ntfy(process.env.NTFY_CONFIG || join(homedir(), '.config', 'julia-runner', 'ntfy.json')),
    levels,
    test: process.env.JULIA_DISK_TEST === '1',
  });
  console.log(`/ is ${status.percentFull}% full, ${status.freeGB} GB free; told: ${status.told.join(' ') || 'nothing'}${status.sendProblem ? `; SEND FAILED: ${status.sendProblem}` : ''}`);
  process.exitCode = status.sendProblem ? 1 : 0;
}
