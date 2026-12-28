// Where the cleaner and the disk alert leave what they did: `~/.local/state/julia-disk`, or
// JULIA_DISK_STATE. `events.log` holds one line for each thing that happened, newest last.
//
// This file and the two `disk-alert` files are copied out of the repository when the alert is
// installed, so they import only Node and each other.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

// One file for each run that has not yet ended well, in `failures/`. A later run cannot replace it:
// only the alert removes it, after the phone was told. `failures.jsonl` keeps them for `pnpm observe`.
type Failure = { startedAt: number; finishedAt?: number; error?: string };
const UNFINISHED = 'it started and never finished';

export function startRun(folder: string, at: number): string {
  const file = join(folder, 'failures', `${at}-${randomBytes(6).toString('hex')}.json`);
  writeJson(file, { startedAt: at } satisfies Failure);
  return file;
}

/** Without an `error` the run ended well, and there is nothing to tell. */
export function endRun(folder: string, file: string, startedAt: number, at: number, error?: string) {
  if (error === undefined) return rmSync(file, { force: true });
  writeJson(file, { startedAt, finishedAt: at, error } satisfies Failure);
  noteFailure(folder, at, error);
}

/** For `pnpm observe`, which shows it whether or not the phone was told. */
export function noteFailure(folder: string, at: number, error: string) {
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, 'failures.jsonl'), `${JSON.stringify({ at, error })}\n`);
}

/** Writes down a run found killed, dated when it was found, so that a look back at the last hour sees it. */
function settleLost(folder: string, now: number, lostAfter: number) {
  for (const { file, run } of runs(folder)) {
    if (run.error === undefined && now - run.startedAt > lostAfter) endRun(folder, file, run.startedAt, now, UNFINISHED);
  }
}

function runs(folder: string): { file: string; run: Failure }[] {
  let names: string[];
  try {
    names = readdirSync(join(folder, 'failures')).filter(name => name.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return names.flatMap(name => {
    const file = join(folder, 'failures', name);
    const run = readJson<Failure>(file);
    return run ? [{ file, run }] : [];
  });
}

/** Runs that failed, or began `lostAfter` ago and never ended, oldest first. */
export function pendingFailures(folder: string, now: number, lostAfter: number): { file: string; at: number; error: string }[] {
  settleLost(folder, now, lostAfter);
  return runs(folder)
    .flatMap(({ file, run }) => (run.error === undefined ? [] : [{ file, at: run.finishedAt ?? run.startedAt, error: run.error }]))
    .sort((a, b) => a.at - b.at);
}

/** Every failure since `from`, told to the phone or not. */
export function failuresSince(folder: string, from: number, now: number, lostAfter: number): { at: number; error: string }[] {
  settleLost(folder, now, lostAfter);
  let text = '';
  try {
    text = readFileSync(join(folder, 'failures.jsonl'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line) as { at: number; error: string })
    .filter(failure => failure.at >= from).sort((a, b) => a.at - b.at);
}

/** A clean that failed before it could write that it had started, so the alert still hears of it. */
export function startupFailed(folder: string, mode: string, error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).split('\n')[0];
  const at = Date.now();
  endRun(folder, startRun(folder, at), at, at, `it did not start: ${message}`);
  writeJson(join(folder, 'cleaner.json'), { startedAt: at, finishedAt: at, mode, exit: 2, error: `it did not start: ${message}`, at: pacific(at) } satisfies CleanerRun);
  logEvent(folder, `clean-failed: did not start: ${message}`, at);
}

/** The last `--apply`, as `cleaner.json` keeps it. `finishedAt` is missing while it runs. */
export type CleanerRun = { startedAt: number; finishedAt?: number; mode: string; head?: string; exit?: number; freedBytes?: number; removed?: number; kept?: number; error?: string; at?: string };
