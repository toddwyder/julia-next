// Which of the sync's events are worth sending: it runs a thousand times a day.
import type { RecipeEvent } from '../lib/recipe-events.ts';

const AGAIN_AFTER = 3_600_000;
/** When each failure was last sent, by its code. */
export type Reported = { [code: string]: number };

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
