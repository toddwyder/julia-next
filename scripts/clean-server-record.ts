// What `pnpm clean-server --apply` writes down, and what `--check` says about the disk alert.
import { join } from 'node:path';

import type { Plan, Target } from './clean-server-run.ts';
import { endRun, logEvent, pacific, readJson, startRun, writeJson, type CleanerRun } from './disk-state.ts';

/** The alert's timer runs every 15 minutes, so three missed runs mean it has stopped. */
export const ALERT_STALE_AFTER = 45 * 60_000;

export type Recorded = Plan & { removed: Target[]; failed: string[]; exit: number };

type Run = { folder: string; mode: string; head: string; now: () => number; free: () => number };

/**
 * Runs a clean and writes it down: that it started, each thing removed, each kept and why, and how it
 * ended. A run that throws is written down as failed and thrown on; one that is killed is left
 * started, which the disk alert tells.
 */
export function record({ folder, mode, head, now, free }: Run, clean: () => Recorded): { exit: number; freed: number } {
  const file = join(folder, 'cleaner.json');
  const run: CleanerRun = { startedAt: now(), mode, head, at: pacific(now()) };
  const before = free();
  writeJson(file, run);
  const pending = startRun(folder, run.startedAt);
  logEvent(folder, `clean-started mode=${mode} head=${head}`, now());
  let result: Recorded;
  try {
    result = clean();
  } catch (error) {
    const message = (error as Error).message.split('\n')[0];
    writeJson(file, { ...run, finishedAt: now(), exit: 2, error: message });
    endRun(folder, pending, run.startedAt, now(), message);
    logEvent(folder, `clean-failed: ${message}`, now());
    throw error;
  }
  const freed = free() - before;
  for (const { path, why } of result.removed) logEvent(folder, `removed ${path} (${why})`, now());
  const kept = [...result.refused, ...result.needsHuman];
  for (const line of kept) logEvent(folder, `kept ${line}`, now());
  for (const line of result.unreadable) logEvent(folder, `could-not-read ${line}`, now());
  for (const line of result.failed) logEvent(folder, `clean-error ${line}`, now());
  const wrong = result.failed[0] ?? (result.unreadable.length ? `could not read ${result.unreadable[0]}` : undefined);
  writeJson(file, {
    ...run, finishedAt: now(), exit: result.exit, freedBytes: freed, removed: result.removed.length, kept: kept.length,
    ...(wrong && { error: wrong }),
  });
  endRun(folder, pending, run.startedAt, now(), result.exit === 2 ? wrong ?? 'it could not read everything it needed' : undefined);
  logEvent(folder, `clean-finished exit=${result.exit} removed=${result.removed.length} kept=${kept.length} freed-bytes=${freed}`, now());
  return { exit: result.exit, freed };
}

/** Why the disk alert cannot be relied on, or nothing. */
export function alertProblem(folder: string, now: number, outOfDate: () => string[]): string | undefined {
  const status = readJson<{ checkedAtMs?: number; checkedAt?: string; sendProblem?: string }>(join(folder, 'status.json'));
  const fix = 'Run `pnpm install-disk-alert`.';
  if (!status?.checkedAtMs) return `WARNING: the disk alert has never run. ${fix}`;
  if (now - status.checkedAtMs > ALERT_STALE_AFTER) return `WARNING: the disk alert has not run since ${status.checkedAt}. ${fix}`;
  if (status.sendProblem) return `WARNING: the disk alert could not send its last message: ${status.sendProblem}`;
  const old = outOfDate();
  return old.length ? `WARNING: the installed disk alert differs from this checkout (${old.join(', ')}). ${fix}` : undefined;
}
