// Where the cleaner and the disk alert leave what they did: `~/.local/state/julia-disk`, or
// JULIA_DISK_STATE. `events.log` holds one line for each thing that happened, newest last.
//
// This file and `disk-alert.ts` are copied out of the repository when the alert is installed, so
// they import only Node and each other.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOG_LIMIT = 1024 ** 2;

/** The last `--apply`, as `cleaner.json` keeps it. `finishedAt` is missing while it runs. */
export type CleanerRun = { startedAt: number; finishedAt?: number; mode: string; exit?: number; error?: string };

export const stateDir = () => process.env.JULIA_DISK_STATE || join(homedir(), '.local', 'state', 'julia-disk');

/** As the owner reads a time: `12/27/2026, 22:15 PST`. */
export const pacific = (at: number) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
}).format(at);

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

/** One line in `events.log`, which is moved to `events.log.1` at 1 MB. */
export function logEvent(folder: string, line: string) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'events.log');
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_LIMIT) renameSync(file, `${file}.1`);
  appendFileSync(file, `${pacific(Date.now())} ${line.replace(/\s*\n\s*/g, ' ')}\n`);
}
