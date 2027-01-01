// Puts the halves of each shopping-list change together for `pnpm observe` (JUL-513): one line a
// change, with the time of each part. lib/shopping/timing.ts says what each phone reports.
import { AXIOM_DATASET, type Row } from './observe-plan.ts';

export const timingApl = (kept: string) =>
  `['${AXIOM_DATASET}'] ${kept} | where event == "julia-next.recipes" | where column_ifexists("action", "") == "shopping-timing" | where column_ifexists("kind", "") != "" | order by _time desc | limit 600`;

const number = (row: Row | undefined, name: string) => (typeof row?.[name] === 'number' ? row[name] as number : undefined);
const text = (row: Row | undefined, name: string) => (typeof row?.[name] === 'string' && row[name] ? row[name] as string : undefined);
const ms = (value: number) => (Math.abs(value) < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);

/** From the server taking a change to another phone having it, and no finer than both clocks allow. */
function middle(sent: Row, heard: Row): string {
  const [tap, took, at] = [number(sent, 'tap'), number(sent, 'took'), number(heard, 'at')];
  const [mine, theirs] = [number(sent, 'rtt'), number(heard, 'rtt')];
  if (tap === undefined || took === undefined || at === undefined) return '?';
  if (mine === undefined || theirs === undefined) return 'unknown (a clock was not read)';
  const between = at - (tap + took);
  const unsure = Math.max(1, Math.round((mine + theirs) / 2));
  return between < unsure ? `under ${ms(unsure)}` : `${ms(between)} ±${ms(unsure)}`;
}

const hasClock = (row: Row | undefined) => number(row, 'rtt') !== undefined;

function line(sent: Row | undefined, heard: Row | undefined, looked: Row | undefined, ambiguous = false): string {
  const bothClocks = hasClock(sent) && hasClock(heard);
  const taken = number(sent, 'tap') === undefined ? undefined : number(sent, 'tap')! + (number(sent, 'took') ?? 0);
  const since = number(heard, 'since');
  const marks = [
    text(sent, 'mark') && `changing phone ${text(sent, 'mark')}`,
    // A second look that put it on the screen in view counts, whatever became of the listener's late copy.
    (!looked || text(looked, 'mark')) && text(heard, 'mark') && `other phone ${text(heard, 'mark')}`,
    text(looked, 'mark') && `second look’s phone ${text(looked, 'mark')}`,
    bothClocks && taken !== undefined && since !== undefined && taken < since && 'made before the other list was looking',
  ].filter(Boolean);
  const parts = [
    sent
      ? `tap→server ${number(sent, 'took') === undefined ? '?' : ms(number(sent, 'took')!)}`
      : (ambiguous ? 'which tap is unknown (a clock was not read)' : 'no word from the changing phone'),
    ...(heard ? [
      ...(sent ? [`server→listener ${middle(sent, heard)}`] : []),
      number(heard, 'screen') === undefined ? 'not painted' : `listener→screen ${ms(number(heard, 'screen')!)}`,
      `listening ${ms(number(heard, 'age') ?? 0)} (${text(heard, 'way') ?? '?'})`,
    ] : [ambiguous ? 'which arrival is unknown (a clock was not read)' : 'no word from the other phone']),
  ];
  if (looked) parts.push(`second look had it ${sent ? `${middle(sent, looked)} after the server` : 'first'}`);
  // A marked change says how long it took and is not one to call slow.
  if (marks.length) parts.push(`NOT COUNTED: ${marks.join(', ')}`);
  if ([sent, heard, looked].some(one => text(one, 'browser'))) parts.push('browser=headless');
  return `${parts.join(' | ')} | link ${text(sent, 'link') ?? text(heard, 'link') ?? text(looked, 'link') ?? '?'}`;
}

/**
 * The tap this arrival came from: the nearest one before it, as far as two clocks can tell. With a
 * clock not read there is no order, so one tap is taken as it and several are not guessed between.
 */
function tapOf(sent: Row[], arrival: Row): { tap?: Row; ambiguous?: boolean } {
  const ordered = hasClock(arrival) && sent.every(hasClock);
  if (!ordered && sent.length > 1) return { ambiguous: true };
  const canFollow = (one: Row) => (number(one, 'tap') ?? Infinity) <= (number(arrival, 'at') ?? -Infinity) + number(one, 'rtt')! + number(arrival, 'rtt')!;
  return { tap: sent.filter(one => !ordered || canFollow(one)).sort((a, b) => number(b, 'tap')! - number(a, 'tap')!)[0] };
}

/** The newest `most` changes, each on one line for each phone that heard of it. */
export function formatTimings(events: Row[], most = 20): string {
  const changes = new Map<string, Row[]>();
  for (const event of events) {
    const key = `${event.made} ${event.op}`;
    changes.set(key, [...(changes.get(key) ?? []), event]);
  }
  return [...changes.values()].slice(0, most).flatMap(halves => {
    const of = (kind: string) => halves.filter(one => one.kind === kind);
    const sent = of('sent');
    const looked = of('looked').map(one => ({ one, ...tapOf(sent, one) }));
    const heard = of('heard').map(one => ({ one, ...tapOf(sent, one) }));
    const anyAmbiguous = heard.some(one => one.ambiguous);
    const pairs: [Row | undefined, Row | undefined, boolean][] = heard.map(({ tap, one, ambiguous }) => [tap, one, Boolean(ambiguous)]);
    // A tap no phone has reported hearing keeps its own line.
    pairs.push(...sent.filter(one => pairs.every(([used]) => used !== one)).map((one): [Row, undefined, boolean] => [one, undefined, anyAmbiguous]));
    if (!pairs.length) pairs.push([undefined, undefined, false]);
    const lookedFor = (from: Row | undefined) => looked.find(one => !one.ambiguous && one.tap === from)?.one;
    return pairs.map(([from, to, ambiguous]) => {
      // Newest first, so the last is when it happened.
      const when = from ?? to ?? halves.at(-1)!;
      // The line is named by when the item was added, which finds a change without naming the item.
      const added = typeof when.made === 'number' && when.made > 1e12 ? ` of an item added ${new Date(when.made).toISOString()}` : '';
      return `${when._time} ${when.op}${added}: ${line(from, to, lookedFor(from), ambiguous)}`;
    });
  }).join('\n');
}
