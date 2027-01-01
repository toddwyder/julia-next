// The one way a total time is typed, for the import review, a typed-in recipe and an edit.

import { MAX_TOTAL_MINUTES } from './recipe-record.js';

export const TOTAL_TIME_PROBLEM = 'Write the total time as minutes or as hours and minutes, such as 45 or 1 h 30, or leave it blank.';

const MINUTES = String.raw`(?:m|min|mins|minute|minutes)`;
const TYPED = new RegExp(String.raw`^(?:(\d+)\s*(?:h|hr|hrs|hour|hours)(?:\s*([0-5]?\d)\s*${MINUTES}?)?|(\d+)\s*${MINUTES}?)$`, 'i');

/** Minutes for what was typed, null for an empty box, and undefined for what is no time. */
export function parseTotalTime(typed: string): number | null | undefined {
  const text = typed.trim();
  if (!text) return null;
  // 1:30 is an hour and a half.
  const found = TYPED.exec(text.replace(/^(\d+):([0-5]\d)$/, '$1 h $2'));
  if (!found) return undefined;
  const [, hours, extra, alone] = found;
  const minutes = alone === undefined ? Number(hours) * 60 + Number(extra ?? 0) : Number(alone);
  return minutes >= 1 && minutes <= MAX_TOTAL_MINUTES ? minutes : undefined;
}
