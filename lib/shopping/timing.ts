// The time each part of a shared shopping-list change takes, for every change (JUL-513). The phone
// that makes it reports when it was tapped and how long the server took to answer; each phone that
// hears of it reports when its listener brought it and when it was on the screen. `pnpm observe`
// puts the halves together. A change is named by when the item was added, never by the item.
//
// It only watches. Nothing here is awaited by the list, and a fault of its own is told once.
import { onInterrupted, onReturned } from './slow.ts';
import type { Way } from './second-look.ts';

/** The database connection setting the app runs with, so that lines from before and after a change to it can be told apart. */
export const LINK = 'auto';
/** How long halves wait to be sent together. */
export const WAIT = 5_000;
export const MOST = 50;

export type Op = 'add' | 'tick' | 'untick' | 'remove';
/** One phone's part in one change. Times ending the names below are the server's clock, in milliseconds. */
export type Half = {
  kind: 'sent' | 'heard' | 'looked';
  op: Op;
  /** When the item was added, which both phones know. */
  made: number;
  /** sent: the tap, and how long until the server answered. */
  tap?: number; took?: number;
  /** heard, looked: when it arrived; heard: how long until the next painted frame. */
  at?: number; screen?: number;
  /** heard: when the list began listening, and for how long it had. */
  since?: number; age?: number;
  way?: Way;
  /** The round trip of the clock request, which bounds how wrong this phone's times are. */
  rtt?: number;
  mark?: 'offline' | 'hidden' | 'no-clock';
  link: string;
};

export type Clock = { offset: number; rtt: number };
type Row = { id: string; createdAt: string; done: boolean };

export type TimingOptions = {
  send: (halves: Half[]) => void;
  /** How far the server's clock is from this one. */
  clock: () => Promise<Clock>;
  fault: (thrown: unknown) => void;
  now?: () => number;
  painted?: (done: () => void) => void;
};

export function shoppingTiming({ send, clock, fault, now = Date.now, painted = done => requestAnimationFrame(() => requestAnimationFrame(done)) }: TimingOptions) {
  let known: Clock | null = null;
  let asking = false;
  let told = false;
  let waiting: Half[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Each item's day of adding, for a removal, which is given only an id. */
  const added = new Map<string, number>();
  /** This page's own changes, which its listener brings back and which are not news. */
  const own = new Set<string>();

  const tell = (thrown: unknown) => {
    if (told) return;
    told = true;
    // unreported: there is nowhere to report that reporting failed
    try { fault(thrown); } catch {}
  };
  /** Runs a piece of the watching. Its fault is told once, and never reaches the list. */
  const safely = <T>(run: () => T): T | undefined => {
    try {
      return run();
    } catch (thrown) {
      tell(thrown);
      return undefined;
    }
  };
  const ask = () => {
    safely(() => {
      if (known || asking || !navigator.onLine) return;
      asking = true;
      void clock().then(answer => { known = answer; }, tell).finally(() => { asking = false; });
    });
  };
  /** This phone's times moved to the server's clock, once that is known. */
  const placed = (half: Half): Half => {
    if (!known) return { ...half, mark: half.mark ?? 'no-clock' };
    const move = (time?: number) => (time === undefined ? undefined : Math.round(time + known!.offset));
    return { ...half, tap: move(half.tap), at: move(half.at), since: move(half.since), rtt: Math.round(known.rtt) };
  };
  const flush = () => safely(() => {
    clearTimeout(timer);
    timer = undefined;
    while (waiting.length) send(waiting.splice(0, MOST).map(placed));
  });
  const queue = (half: Half) => {
    waiting.push(half);
    timer ??= setTimeout(flush, WAIT);
  };
  const key = (op: Op, made: number) => `${op} ${made}`;

  return {
    /** This phone made a change. `written` settles when the server answers. */
    wrote(change: Op, id: string, written: Promise<void>, createdAt?: string) {
      safely(() => {
        ask();
        const made = createdAt === undefined ? added.get(id) : Date.parse(createdAt);
        if (made === undefined || !Number.isFinite(made)) return;
        added.set(id, made);
        own.add(key(change, made));
        const tap = now();
        let mark: Half['mark'] = navigator.onLine ? undefined : 'offline';
        if (document.visibilityState === 'hidden') mark = 'hidden';
        const stop = onInterrupted(() => { mark ??= navigator.onLine ? 'hidden' : 'offline'; });
        written.then(
          () => safely(() => queue({ kind: 'sent', op: change, made, tap, took: Math.round(now() - tap), mark, link: LINK })),
          // unreported: a refused write is the shopping source's to report
          () => own.delete(key(change, made)),
        ).finally(stop);
      });
    },
    /** An open list. Call `heard` with each of the listener's answers, and `close` when it is left. */
    list(way: Way) {
      let since = now();
      let rows: Map<string, Row> | null = null;
      const stops = safely(() => {
        ask();
        return [
          onReturned(() => { since = now(); way = 'return'; }),
          onInterrupted(flush),
        ];
      });
      const heardHalf = (change: Op, made: number, at: number) => {
        const half: Half = { kind: 'heard', op: change, made, at, since, age: Math.round(at - since), way, link: LINK };
        if (document.visibilityState === 'hidden') return queue({ ...half, mark: 'hidden' });
        // A page hidden pauses painting, so the time until it says nothing of the sync.
        let mark: Half['mark'];
        const stop = onInterrupted(() => { mark ??= navigator.onLine ? 'hidden' : 'offline'; });
        painted(() => safely(() => {
          stop();
          queue({ ...half, screen: Math.round(now() - at), mark });
        }));
      };
      return {
        /** `stale` is a kept copy, which says nothing; `pending` are the items this device has yet to send. */
        heard(items: readonly Row[], stale: boolean, pending: ReadonlySet<string> = new Set()) {
          safely(() => {
            if (stale) return;
            const at = now();
            const next = new Map(items.map(item => [item.id, item]));
            for (const item of items) added.set(item.id, Date.parse(item.createdAt));
            const changes: [Op, Row][] = [];
            for (const item of items) {
              const before = rows?.get(item.id);
              // The first answer holds the whole list: only what was added since it was asked is news.
              if (!before && (rows || Date.parse(item.createdAt) >= since)) changes.push(['add', item]);
              else if (!before) continue;
              else if (before.done !== item.done) changes.push([item.done ? 'tick' : 'untick', item]);
            }
            for (const [id, item] of rows ?? []) if (!next.has(id)) changes.push(['remove', item]);
            rows = next;
            for (const [change, item] of changes) {
              const made = Date.parse(item.createdAt);
              const mine = own.delete(key(change, made));
              if (mine || pending.has(item.id) || !Number.isFinite(made)) continue;
              heardHalf(change, made, at);
            }
          });
        },
        /** The second look changed these on the screen before the listener brought them. */
        looked(changes: readonly (readonly [Op, Row])[]) {
          safely(() => {
            const at = now();
            let mark: Half['mark'] = document.visibilityState === 'hidden' ? 'hidden' : undefined;
            const stop = onInterrupted(() => { mark ??= navigator.onLine ? 'hidden' : 'offline'; });
            painted(() => safely(() => {
              stop();
              for (const [change, item] of changes) {
                queue({ kind: 'looked', op: change, made: Date.parse(item.createdAt), at: now(), screen: Math.round(now() - at), mark, link: LINK });
              }
            }));
          });
        },
        close() {
          safely(() => {
            stops?.forEach(stop => stop());
            flush();
          });
        },
      };
    },
  };
}

export type ShoppingTiming = ReturnType<typeof shoppingTiming>;

/** Asks the server its time, and takes it to have been read halfway through the round trip. */
export async function serverClock(fetchImpl: typeof fetch = fetch, now: () => number = Date.now): Promise<Clock> {
  const asked = now();
  const response = await fetchImpl('/api/recipe-events', { cache: 'no-store' });
  const answered = now();
  const { now: server } = await response.json() as { now: unknown };
  if (typeof server !== 'number') throw Object.assign(new Error('the server told no time'), { name: 'ClockError' });
  return { offset: server - (asked + answered) / 2, rtt: answered - asked };
}
