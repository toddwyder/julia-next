// Which of the sync's events are worth sending: it runs a thousand times a day.
import type { RecipeEvent } from '../lib/recipe-events.ts';
import type { KeepStatus } from '../lib/shopping/keep.ts';
import { KeepError } from './keep-helper.ts';

const AGAIN_AFTER = 3_600_000;
/** When each failure was last sent, by its code. */
export type Reported = { [code: string]: number };

/** What a round that threw is called, and whether only a person can put it right. */
export function failureOf(thrown: unknown): { problem: string; needsPerson: boolean } {
  const problem = thrown instanceof KeepError ? thrown.problem : 'failed';
  return { problem, needsPerson: problem === 'never-signed-in' || problem === 'not-signed-in' || problem === 'rejected' };
}

/** Whether a sign-in was ever kept: the sync has read the list, or kept the code the page left. */
export const signInWasKept = (status: KeepStatus) => Boolean(status.lastSyncAt || (status.codeAt && !status.codeRefused));

/**
 * Sends a failure at once and then hourly while it lasts, a success only when it ends a failure,
 * and everything that is not about failing each time.
 */
export function dueReport(reported: Reported, event: RecipeEvent, now: number): { send: boolean; reported: Reported } {
  if (event.action !== 'keep-sync') return { send: true, reported };
  if (event.outcome === 'ok') {
    // 'stale' ends with the same success as the failure that caused it.
    return { send: Object.keys(reported).length > 0, reported: {} };
  }
  const code = event.code ?? 'failed';
  if (reported[code] !== undefined && now - reported[code] < AGAIN_AFTER) return { send: false, reported };
  return { send: true, reported: { ...reported, [code]: now } };
}
