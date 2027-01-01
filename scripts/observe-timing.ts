// Puts the halves of each shopping-list change together for `pnpm observe` (JUL-513): one line a
// change, with the time of each part. lib/shopping/timing.ts says what each phone reports.
import { AXIOM_DATASET, type Row } from './observe-plan.ts';

export const timingApl = (kept: string) =>
  `['${AXIOM_DATASET}'] ${kept} | where event == "julia-next.recipes" | where column_ifexists("action", "") == "shopping-timing" | where column_ifexists("kind", "") != "" | order by _time desc | limit 600`;

const number = (row: Row | undefined, name: string) => (typeof row?.[name] === 'number' ? row[name] as number : undefined);
const text = (row: Row | undefined, name: string) => (typeof row?.[name] === 'string' && row[name] ? row[name] as string : undefined);
const ms = (value: number) => (Math.abs(value) < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);

/** From the server taking a change to a listener bringing it, and no finer than both clocks allow. */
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
  const found = number(looked, 'at');
  if (found !== undefined) parts.push(`second look had it ${taken === undefined ? 'first' : `${ms(found - taken)} after the server`}`);
  // A marked change says how long it took and is not one to call slow.
  if (marks.length) parts.push(`NOT COUNTED: ${marks.join(', ')}`);
  return `${parts.join(' | ')} | link ${text(sent, 'link') ?? text(heard, 'link') ?? '?'}`;
}

/** The newest `most` changes, each on one line for each phone that heard of it. */
export function formatTimings(events: Row[], most = 20): string {
  const changes = new Map<string, Row[]>();
  for (const event of events) {
    const key = `${event.made} ${event.op}`;
    changes.set(key, [...(changes.get(key) ?? []), event]);
  }
  return [...changes.values()].slice(0, most).flatMap(halves => {
    // Newest first, so the last is when it happened.
    const when = halves.at(-1)!;
    const of = (kind: string) => halves.filter(one => one.kind === kind);
    const heard = of('heard');
    // The line is named by when the item was added, which finds a change without naming the item.
    const added = typeof when.made === 'number' && when.made > 1e12 ? ` of an item added ${new Date(when.made).toISOString()}` : '';
    return (heard.length ? heard : [undefined]).map(one => `${when._time} ${when.op}${added}: ${line(of('sent')[0], one, of('looked')[0])}`);
  }).join('\n');
}
