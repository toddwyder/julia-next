// Looks at how full the server's disks are and tells Todd's phone, on its own: a systemd user timer
// runs it every 15 minutes, so nothing depends on an agent being there. `pnpm install-disk-alert`
// sets that up.
//
// It tells him when `/`, `/srv/agent` or `/srv/agent/work` passes 70, 80 and 90% full, when at the
// rate of the last 6 hours it would be full within 24 and is at least 60% full, and when a `pnpm clean-server --apply` failed.
// Each is sent once, and again only after it has passed and come back. A send that fails is tried
// again next time.
//
// What it saw is in `status.json` and what it did in `events.log`, both in `~/.local/state/julia-disk`.
// Messages go through the ntfy topic this server already alerts his phone on, named in
// ~/.config/julia-runner/ntfy.json. The topic is a secret and is never printed.
//
// To try it without touching the real state: JULIA_DISK_STATE=<folder> JULIA_DISK_LEVELS=20
// JULIA_DISK_TEST=1 node scripts/disk-alert.ts. JULIA_DISK_TEST marks the message as a test.
import { existsSync, statfsSync } from 'node:fs';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { logEvent, pacific, readJson, stateDir, writeJson, type CleanerRun } from './disk-state.ts';

const HOUR = 3_600_000;
const GB = 1024 ** 3;
const LEVELS = [70, 80, 90];
/** A level is told again only after the disk has been this many points under it. */
const REARM_POINTS = 3;
const FULL_WITHIN_HOURS = 24;
const FULL_REARM_HOURS = 36;
/** Below this a fast fill is not told: a big install or build on a roomy disk looks like one. */
const FULL_FROM_PERCENT = 60;
/** How far back the rate is taken from, and the least it takes to call it one. */
const RATE_WINDOW = 6 * HOUR;
const RATE_LEAST_SPAN = HOUR;
const RATE_LEAST_DROP = GB;
/** A clean that has not ended by now was killed. */
const RUN_LOST_AFTER = 2 * HOUR;
/** The second disk, and Julia's share of it, which has a limit of its own and fills first. */
const DISKS = ['/', '/srv/agent', '/srv/agent/work'];

type Sample = { at: number; free: number };
export type Reading = { path: string; used: number; free: number };
type Memory = { samples: Record<string, Sample[]>; told: string[] };

/** Percent full the way `df` counts it: of the space an ordinary user can have. */
const percentFull = ({ used, free }: Reading) => Math.ceil((used / (used + free)) * 100);

/** Hours until no space is left at the rate of late, or nothing if it is not filling. */
function hoursToFull(samples: Sample[]): number | undefined {
  let from = 0;
  // Space that came back by a lot starts the rate again: it was cleaned.
  for (let index = 1; index < samples.length; index++) if (samples[index].free - samples[index - 1].free >= GB) from = index;
  const [first, last] = [samples[from], samples.at(-1)!];
  if (last.at - first.at < RATE_LEAST_SPAN || first.free - last.free < RATE_LEAST_DROP) return undefined;
  return last.free / ((first.free - last.free) / ((last.at - first.at) / HOUR));
}

type Options = { folder: string; disks: Reading[]; now: number; send: (title: string, message: string) => Promise<string>; levels?: number[]; test?: boolean };

export async function tick({ folder, disks, now, send, levels = LEVELS, test }: Options) {
  const memory = readJson<Memory>(join(folder, 'alert-memory.json'));
  const before = memory?.told ?? [];
  const samples: Memory['samples'] = {};
  const told: string[] = [];
  let sendProblem: string | undefined;

  const tell = async (keys: string[], title: string, message: string) => {
    const marked = test ? `TEST, ignore: ${title}` : title;
    try {
      const id = await send(marked, message);
      told.push(...keys);
      logEvent(folder, `alert-sent "${marked}" ${id}`);
    } catch (error) {
      sendProblem = (error as Error).message;
      logEvent(folder, `alert-send-failed "${marked}": ${sendProblem}`);
    }
  };

  const seen = [];
  for (const reading of disks) {
    const { path, free } = reading;
    const percent = percentFull(reading);
    samples[path] = [...(memory?.samples[path] ?? []).filter(sample => sample.at >= now - RATE_WINDOW), { at: now, free }];
    const hours = hoursToFull(samples[path]);
    const left = `${percent}% full, ${(free / GB).toFixed(1)} GB free.`;
    const name = path === '/' ? 'Julia server disk' : `Julia server disk ${path}`;
    // When several levels are newly passed only the highest is sent.
    const still = levels.filter(level => before.includes(`${path}:${level}`) && percent > level - REARM_POINTS);
    told.push(...still.map(level => `${path}:${level}`));
    const passed = levels.filter(level => percent >= level && !still.includes(level)).sort((a, b) => a - b);
    if (passed.length) {
      await tell(passed.map(level => `${path}:${level}`), `${name} is ${percent}% full`, `It passed ${passed.at(-1)}%. ${left} \`pnpm clean-server\` lists what can go.`);
    }
    const soon = `${path}:full-soon`;
    if (before.includes(soon) && hours !== undefined && hours < FULL_REARM_HOURS) told.push(soon);
    else if (percent >= FULL_FROM_PERCENT && hours !== undefined && hours < FULL_WITHIN_HOURS) {
      await tell([soon], `${name} may be full in ${Math.max(1, Math.round(hours))} hours`, `It is filling fast. ${left}`);
    }
    seen.push({ path, percentFull: percent, freeGB: Number((free / GB).toFixed(1)) });
  }

  const clean = readJson<CleanerRun>(join(folder, 'cleaner.json'));
  const lost = clean && clean.finishedAt === undefined && now - clean.startedAt > RUN_LOST_AFTER;
  if (clean && (clean.exit === 2 || lost)) {
    const key = `failed:${clean.startedAt}`;
    if (before.includes(key)) told.push(key);
    else await tell([key], 'Julia server cleaner failed', `A disk clean did not work: ${clean.error ?? 'it started and never finished'}`);
  }

  writeJson(join(folder, 'alert-memory.json'), { samples, told } satisfies Memory);
  const status = { checkedAt: pacific(now), checkedAtMs: now, disks: seen, told, sendProblem, lastClean: clean };
  writeJson(join(folder, 'status.json'), status);
  return status;
}

/** Over IPv4: ntfy rate-limits this server's shared IPv6 range. */
function ntfy(title: string, message: string): Promise<string> {
  const config = join(homedir(), '.config', 'julia-runner', 'ntfy.json');
  const { server, topic } = readJson<{ server: string; topic: string }>(config) ?? {};
  if (!server || !topic) return Promise.reject(new Error(`no ntfy server and topic in ${config}`));
  const url = new URL(encodeURIComponent(topic), server.endsWith('/') ? server : `${server}/`);
  return new Promise((resolve, reject) => {
    const sending = request(url, { method: 'POST', family: 4, timeout: 30_000, headers: { Title: title, Priority: 'high', Tags: 'floppy_disk' } }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error(`ntfy answered ${response.statusCode}`));
        resolve(`ntfy id ${/"id":"([A-Za-z0-9]+)"/.exec(body)?.[1]}`);
      });
    });
    sending.on('timeout', () => sending.destroy(new Error('ntfy timed out')));
    sending.on('error', error => reject(new Error(error.message.replaceAll(topic, '<topic>'))));
    sending.end(message);
  });
}

function reading(path: string): Reading {
  const fs = statfsSync(path);
  return { path, used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize };
}

if (import.meta.main) {
  const status = await tick({
    folder: stateDir(),
    disks: DISKS.filter(path => existsSync(path)).map(reading),
    now: Date.now(),
    send: ntfy,
    levels: process.env.JULIA_DISK_LEVELS?.split(',').map(Number),
    test: process.env.JULIA_DISK_TEST === '1',
  });
  console.log(`${status.disks.map(disk => `${disk.path} ${disk.percentFull}% full, ${disk.freeGB} GB free`).join('; ')}; told: ${status.told.join(' ') || 'nothing'}${status.sendProblem ? `; SEND FAILED: ${status.sendProblem}` : ''}`);
  process.exitCode = status.sendProblem ? 1 : 0;
}
