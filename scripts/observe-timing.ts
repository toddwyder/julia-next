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

function line(sent: Row | undefined, heard: Row | undefined, looked: Row | undefined): string {
  const taken = number(sent, 'tap') === undefined ? undefined : number(sent, 'tap')! + (number(sent, 'took') ?? 0);
  const since = number(heard, 'since');
  const marks = [
    text(sent, 'mark') && `changing phone ${text(sent, 'mark')}`,
    text(heard, 'mark') && `other phone ${text(heard, 'mark')}`,
    text(looked, 'mark') && `second look’s phone ${text(looked, 'mark')}`,
    sent && heard && taken !== undefined && since !== undefined && taken < since && 'made before the other list was looking',
  ].filter(Boolean);
  const parts = [
    sent ? `tap→server ${number(sent, 'took') === undefined ? '?' : ms(number(sent, 'took')!)}` : 'no word from the changing phone',
    ...(heard ? [
      ...(sent ? [`server→listener ${middle(sent, heard)}`] : []),
      number(heard, 'screen') === undefined ? 'not painted' : `listener→screen ${ms(number(heard, 'screen')!)}`,
      `listening ${ms(number(heard, 'age') ?? 0)} (${text(heard, 'way') ?? '?'})`,
    ] : ['no word from the other phone']),
  ];
  if (looked) parts.push(`second look had it ${sent ? `${middle(sent, looked)} after the server` : 'first'}`);
  // A marked change says how long it took and is not one to call slow.
  if (marks.length) parts.push(`NOT COUNTED: ${marks.join(', ')}`);
  return `${parts.join(' | ')} | link ${text(sent, 'link') ?? text(heard, 'link') ?? '?'}`;
}

/**
 * The report of the tap this arrival came from: the nearest one before it, as far as two clocks can
 * tell. One whose clock was not read has no place in that order, and is taken when no other is.
 */
function tapOf(sent: Row[], heard: Row): Row | undefined {
  const at = number(heard, 'at') ?? 0;
  const before = sent.filter(one => number(one, 'rtt') !== undefined && (number(one, 'tap') ?? Infinity) <= at + (number(one, 'rtt') ?? 0) + (number(heard, 'rtt') ?? 0));
  return before.sort((a, b) => number(b, 'tap')! - number(a, 'tap')!)[0] ?? sent.find(one => number(one, 'rtt') === undefined);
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
    const pairs: [Row | undefined, Row | undefined][] = of('heard').map(one => [tapOf(sent, one), one]);
    // A tap no phone has reported hearing keeps its own line.
    pairs.push(...sent.filter(one => pairs.every(([used]) => used !== one)).map((one): [Row, undefined] => [one, undefined]));
    if (!pairs.length) pairs.push([undefined, undefined]);
    return pairs.map(([from, to]) => {
      // Newest first, so the last is when it happened.
      const when = from ?? to ?? halves.at(-1)!;
      // The line is named by when the item was added, which finds a change without naming the item.
      const added = typeof when.made === 'number' && when.made > 1e12 ? ` of an item added ${new Date(when.made).toISOString()}` : '';
      return `${when._time} ${when.op}${added}: ${line(from, to, of('looked')[0])}`;
    });
  }).join('\n');
}
