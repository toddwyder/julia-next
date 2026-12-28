// Where the cleaner and the disk alert leave what they did: `~/.local/state/julia-disk`, or
// JULIA_DISK_STATE. `events.log` holds one line for each thing that happened, newest last.
//
// This file and the two `disk-alert` files are copied out of the repository when the alert is
// installed, so they import only Node and each other.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOG_LIMIT = 1024 ** 2;

export const stateDir = (environment: Record<string, string | undefined> = process.env) =>
  environment.JULIA_DISK_STATE || join(homedir(), '.local', 'state', 'julia-disk');

/** As the owner reads a time: `2026-12-27 22:15 PST`. */
export function pacific(at: number): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).formatToParts(at).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

export function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** Written whole or not at all. */
export function writeJson(path: string, value: unknown) {
  mkdirSync(join(path, '..'), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

/** One line in `events.log`. The log is moved to `events.log.1` at 1 MB, so it never grows on. */
export function logEvent(folder: string, line: string, at = Date.now()) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'events.log');
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_LIMIT) renameSync(file, `${file}.1`);
  appendFileSync(file, `${pacific(at)} ${line.replace(/\s*\n\s*/g, ' ')}\n`);
}

/** A clean that failed before it could write that it had started, so the alert still hears of it. */
export function startupFailed(folder: string, mode: string, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).split('\n')[0];
  const at = Date.now();
  writeJson(join(folder, 'cleaner.json'), { startedAt: at, finishedAt: at, mode, exit: 2, error: `it did not start: ${message}`, at: pacific(at) } satisfies CleanerRun);
  logEvent(folder, `clean-failed: did not start: ${message}`, at);
}

/** The last `--apply`, as `cleaner.json` keeps it. `finishedAt` is missing while it runs. */
export type CleanerRun = { startedAt: number; finishedAt?: number; mode: string; head?: string; exit?: number; freedBytes?: number; removed?: number; kept?: number; error?: string; at?: string };
