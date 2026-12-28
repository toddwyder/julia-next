// What the disk alert decides from numbers alone.
import type { CleanerRun } from './disk-state.ts';

const HOUR = 3_600_000;
const GB = 1024 ** 3;

export const LEVELS = [70, 80, 90];
/** A level is told again only after the disk has been this many points under it. */
export const REARM_POINTS = 3;
export const FULL_WITHIN_HOURS = 24;
export const FULL_REARM_HOURS = 36;
/** How far back the rate is taken from, and the least it takes to call it one. */
export const RATE_WINDOW = 6 * HOUR;
export const RATE_LEAST_SPAN = HOUR;
export const RATE_LEAST_DROP = GB;
/** Free space that came back by this much starts the rate again: it was cleaned. */
export const CLEANED = GB;
export const KEEP_SAMPLES = 48 * HOUR;
/** A cleaner run that has not ended by now was killed. */
export const RUN_LOST_AFTER = 2 * HOUR;
/** It runs after every merge, so this long without one means that stopped. */
export const NO_CLEAN_AFTER = 7 * 24 * HOUR;

export type Sample = { at: number; free: number };

/** Percent full the way `df` counts it: of the space an ordinary user can have. */
export const percentFull = ({ used, free }: { used: number; free: number }) => Math.ceil((used / (used + free)) * 100);

/** Hours until no space is left at the rate of late, or nothing if it is not filling. */
export function hoursToFull(samples: Sample[], now: number): number | undefined {
  const recent = samples.filter(sample => sample.at >= now - RATE_WINDOW && sample.at <= now).sort((a, b) => a.at - b.at);
  let from = 0;
  for (let index = 1; index < recent.length; index++) if (recent[index].free - recent[index - 1].free >= CLEANED) from = index;
  const [first, last] = [recent[from], recent.at(-1)];
  if (!first || !last || last.at - first.at < RATE_LEAST_SPAN) return undefined;
  const drop = first.free - last.free;
  if (drop < RATE_LEAST_DROP) return undefined;
  return last.free / (drop / ((last.at - first.at) / HOUR));
}

export type Alert = { key: string; title: string; message: string };

/** Why the last clean did not do its job, or nothing. */
export function cleanerProblem(run: CleanerRun | undefined, now: number, watchedSince = now): string | undefined {
  if (now - (run?.startedAt ?? watchedSince) > NO_CLEAN_AFTER) return 'none has run for over 7 days';
  if (!run) return undefined;
  if (run.finishedAt === undefined) return now - run.startedAt > RUN_LOST_AFTER ? 'it started and never finished' : undefined;
  return run.exit === 2 ? run.error ?? 'it could not read everything it needed' : undefined;
}

export type Reading = { percent: number; free: number; hours?: number; cleaner?: string };

/**
 * What to send now, and the keys that count as told. A key stays told until its trouble has clearly
 * passed, so each is sent once. When several levels are newly passed only the highest is sent.
 */
export function decide({ percent, free, hours, cleaner }: Reading, told: string[], levels = LEVELS): { send: (Alert & { covers: string[] })[]; told: string[] } {
  const still = told.filter(key => {
    if (key.startsWith('level-')) return percent > Number(key.slice(6)) - REARM_POINTS;
    if (key === 'full-soon') return hours !== undefined && hours < FULL_REARM_HOURS;
    return key === 'cleaner' && cleaner !== undefined;
  });
  const send: (Alert & { covers: string[] })[] = [];
  const left = `${percent}% full, ${(free / GB).toFixed(1)} GB free.`;
  const passed = levels.filter(level => percent >= level && !still.includes(`level-${level}`)).sort((a, b) => a - b);
  const top = passed.at(-1);
  if (top !== undefined) {
    send.push({ key: `level-${top}`, covers: passed.map(level => `level-${level}`), title: `Julia server disk is ${percent}% full`, message: `It passed ${top}%. ${left} \`pnpm clean-server\` lists what can go.` });
  }
  if (hours !== undefined && hours < FULL_WITHIN_HOURS && !still.includes('full-soon')) {
    send.push({ key: 'full-soon', covers: ['full-soon'], title: `Julia server disk may be full in ${Math.max(1, Math.round(hours))} hours`, message: `It is filling fast. ${left}` });
  }
  if (cleaner !== undefined && !still.includes('cleaner')) {
    send.push({ key: 'cleaner', covers: ['cleaner'], title: 'Julia server cleaner failed', message: `The last disk clean did not work: ${cleaner}. ${left}` });
  }
  return { send, told: still };
}
