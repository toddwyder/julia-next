// Looks at how full `/` is and tells Todd's phone, on its own: a systemd user timer runs it every
// 15 minutes, so nothing depends on an agent being there. `pnpm install-disk-alert` sets that up.
//
// It tells him when `/` passes 70, 80 and 90% full, when at the rate of the last 6 hours it would be
// full within 24, and when the last `pnpm clean-server --apply` failed or none has run for 7 days. Each is sent once, and again
// only after the trouble has passed and come back. A send that fails is tried again next time.
//
// What it saw is in `status.json` and what it did in `events.log`, both in `~/.local/state/julia-disk`.
// Messages go through the ntfy topic this server already alerts his phone on, named in
// ~/.config/julia-runner/ntfy.json (NTFY_CONFIG). The topic is a secret and is never printed.
//
// To try it without touching the real state: JULIA_DISK_STATE=<folder> JULIA_DISK_LEVELS=20
// JULIA_DISK_TEST=1 node scripts/disk-alert.ts. JULIA_DISK_TEST marks the message as a test.
import { statfsSync } from 'node:fs';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { cleanerProblem, decide, hoursToFull, KEEP_SAMPLES, LEVELS, percentFull, type Sample } from './disk-alert-plan.ts';
import { logEvent, pacific, readJson, stateDir, writeJson, type CleanerRun } from './disk-state.ts';

export type Deps = {
  folder: string;
  disk: () => { used: number; free: number };
  now: () => number;
  send: (title: string, message: string) => Promise<string>;
  levels?: number[];
  test?: boolean;
};

export type Status = {
  checkedAt: string; checkedAtMs: number; percentFull: number; freeGB: number; hoursToFull: number | null;
  told: string[]; lastSent?: string; sendProblem?: string; lastClean?: CleanerRun;
};

type Memory = { since: number; samples: Sample[]; told: string[]; lastSent?: string };

export async function tick({ folder, disk, now, send, levels = LEVELS, test }: Deps): Promise<Status> {
  const at = now();
  const { used, free } = disk();
  const memory = readJson<Memory>(join(folder, 'alert-memory.json'));
  const samples = [...(memory?.samples ?? []).filter(sample => sample.at > at - KEEP_SAMPLES), { at, free }];
  const clean = readJson<CleanerRun>(join(folder, 'cleaner.json'));
  const percent = percentFull({ used, free });
  const since = memory?.since ?? at;
  const hours = hoursToFull(samples, at);
  const decided = decide({ percent, free, hours, cleaner: cleanerProblem(clean, at, since) }, memory?.told ?? [], levels);
  let { told } = decided;
  let lastSent = memory?.lastSent;
  let sendProblem: string | undefined;
  for (const { covers, title, message } of decided.send) {
    const marked = test ? `TEST, ignore: ${title}` : title;
    try {
      const id = await send(marked, message);
      told = [...told, ...covers];
      lastSent = `${pacific(at)}: ${marked}`;
      logEvent(folder, `alert-sent "${marked}" ${id}`, at);
    } catch (error) {
      sendProblem = (error as Error).message;
      logEvent(folder, `alert-send-failed "${marked}": ${sendProblem}`, at);
    }
  }
  writeJson(join(folder, 'alert-memory.json'), { since, samples, told, lastSent } satisfies Memory);
  const status: Status = {
    checkedAt: pacific(at), checkedAtMs: at, percentFull: percent, freeGB: Number((free / 1024 ** 3).toFixed(1)),
    hoursToFull: hours === undefined ? null : Number(hours.toFixed(1)), told, lastSent, sendProblem, lastClean: clean,
  };
  writeJson(join(folder, 'status.json'), status);
  return status;
}

/** Over IPv4: ntfy rate-limits this server's shared IPv6 range. */
export function ntfy(config: string): Deps['send'] {
  return async (title, message) => {
    const { server, topic } = readJson<{ server: string; topic: string }>(config) ?? {};
    if (!server || !topic) throw new Error(`no ntfy server and topic in ${config}`);
    const url = new URL(encodeURIComponent(topic), server.endsWith('/') ? server : `${server}/`);
    return new Promise((resolve, reject) => {
      const sending = request(url, { method: 'POST', family: 4, timeout: 30_000, headers: { Title: title, Priority: 'high', Tags: 'floppy_disk' } }, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => {
          if (response.statusCode !== 200) return reject(new Error(`ntfy answered ${response.statusCode}`));
          try {
            const { id } = JSON.parse(body) as { id: string };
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

if (import.meta.main) {
  const levels = process.env.JULIA_DISK_LEVELS?.split(',').map(Number);
  const status = await tick({
    folder: stateDir(),
    disk: () => {
      const fs = statfsSync('/');
      return { used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize };
    },
    now: Date.now,
    send: ntfy(process.env.NTFY_CONFIG || join(homedir(), '.config', 'julia-runner', 'ntfy.json')),
    levels,
    test: process.env.JULIA_DISK_TEST === '1',
  });
  console.log(`/ is ${status.percentFull}% full, ${status.freeGB} GB free; told: ${status.told.join(' ') || 'nothing'}${status.sendProblem ? `; SEND FAILED: ${status.sendProblem}` : ''}`);
  process.exitCode = status.sendProblem ? 1 : 0;
}
