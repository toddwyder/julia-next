// The day's Firestore reads of a project, against the free plan's 50,000. They are the counter that
// limit itself uses, so they hold more than the documents read: list calls and what the security
// rules read too. Read from Cloud Monitoring with this machine's Firebase CLI session
// (scripts/firebase-session.mjs), which costs nothing and is not itself a read. A point is a minute
// long and shows up to 4 minutes late (the metric's ingestDelay).
//
// The free allowance starts again at midnight Pacific time.
import { accessToken } from './firebase-session.mjs';

export const DAILY_FREE_READS = 50_000;
const READS = [
  'metric.type="serviceruntime.googleapis.com/quota/rate/net_usage"',
  'resource.labels.service="firestore.googleapis.com"',
  'metric.labels.quota_metric="firestore.googleapis.com/read_operations_per_project"',
].join(' AND ');
const ZONE = 'America/Los_Angeles';

const inZone = (at: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).formatToParts(at).map(part => [part.type, part.value]));

/** Pacific midnight of a calendar date, which is 07:00 UTC in summer and 08:00 in winter. */
function midnight(year: number, month: number, day: number): Date {
  const summer = new Date(Date.UTC(year, month - 1, day, 7));
  return inZone(summer).hour === '00' ? summer : new Date(summer.getTime() + 3_600_000);
}

/** The Pacific day `now` falls in: its date, when it began and when the allowance starts again. */
export function pacificDay(now: Date): { date: string; start: Date; resets: Date } {
  const { year, month, day } = inZone(now);
  return { date: `${year}-${month}-${day}`, start: midnight(+year, +month, +day), resets: midnight(+year, +month, +day + 1) };
}

export type Reading = { now?: Date; token?: () => Promise<string>; fetchImpl?: typeof fetch };

/** Reads of `project` since midnight Pacific. Throws when they cannot be read: never a guess. */
export async function readsToday(project: string, { now = new Date(), token = accessToken, fetchImpl = fetch }: Reading = {}): Promise<number> {
  const { start } = pacificDay(now);
  // Monitoring takes no window under a minute.
  const seconds = Math.max(60, Math.ceil((now.getTime() - start.getTime()) / 1000));
  const query = new URLSearchParams({
    filter: READS,
    'interval.startTime': new Date(now.getTime() - seconds * 1000).toISOString(),
    'interval.endTime': now.toISOString(),
    'aggregation.alignmentPeriod': `${seconds}s`,
    'aggregation.perSeriesAligner': 'ALIGN_SUM',
    'aggregation.crossSeriesReducer': 'REDUCE_SUM',
  });
  const response = await fetchImpl(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${query}`, {
    headers: { authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Google's usage numbers for ${project} answered ${response.status}`);
  const answer = await response.json() as { timeSeries?: { points: { value: { int64Value: string } }[] }[]; nextPageToken?: string; executionErrors?: unknown[] };
  // A part of the numbers would read as fewer than were used.
  if (answer.nextPageToken || answer.executionErrors?.length) throw new Error(`Google's usage numbers for ${project} came back incomplete`);
  // A day with no reads yet has no series at all.
  const reads = (answer.timeSeries ?? []).flatMap(series => series.points).reduce((sum, point) => sum + Number(point.value.int64Value), 0);
  if (!Number.isFinite(reads)) throw new Error(`Google's usage numbers for ${project} could not be read`);
  return reads;
}

const number = (value: number) => value.toLocaleString('en-US');

export function describeReads(project: string, reads: number, now = new Date()): string {
  const { resets } = pacificDay(now);
  const minutes = Math.ceil((resets.getTime() - now.getTime()) / 60_000);
  return `Firestore ${project}: ${number(reads)} of ${number(DAILY_FREE_READS)} free reads used today (${Math.round(reads / DAILY_FREE_READS * 100)}%). `
    + `Resets at midnight Pacific, ${resets.toISOString().slice(0, 16)}Z, in ${Math.floor(minutes / 60)} h ${minutes % 60} min. Google's numbers run up to 4 minutes behind.`;
}
