// A second look at the shopping list, beside its listener (JUL-513). A listener can hear nothing for
// half a minute though the server has the change, while a plain request gets through. So for a while
// after the list starts or comes back into view it asks by plain requests, past the listener: the
// whole list first, unless the listener has just brought the server's, and then how many items there
// are, how many are ticked and how many changes by hand they have had. Where one of these differs
// from what is shown, the whole list is read.
//
// What a read has that the listener does not is shown over the listener's rows, item by item, until
// the listener says something new about that item or a later read agrees with it. While any remain,
// the reads go on. Two opposite changes between the same two looks leave the counts equal, and
// then the listener decides.
//
// What this phone is still sending is the listener's to show: no read undoes it.
import { isShoppingItem, type ShoppingItem } from './list.ts';
import { onInterrupted, onReturned } from './slow.ts';

/** How often it looks, and for how long after the list starts or comes back into view. */
export const EVERY = 1_500;
export const FOR = 32_000;
/** After that, while a read still differs from the listener: this often, and once a minute from `SILENT`, when it is told of. */
export const AFTER = 10_000;
export const SILENT = 120_000;
export const THEN = 60_000;
/** How long the listener gets to bring what a look found, before it is told of as missed. */
export const GRACE = 1_000;
/** How long a count waits for its answer, and a read of the whole list. */
export const PATIENCE = 4_000;
export const READING = 8_000;

/** How this list started: a browser that never had it open, a later open or reload, or a return to view. */
export type Way = 'first' | 'open' | 'return';

/** What was done here to an item: the fields a tick, an un-tick or a change gave it, or that it was removed. */
export type Mine = ReadonlyMap<string, Partial<ShoppingItem> | 'removed'>;

export type Change = ['add' | 'tick' | 'untick' | 'remove', ShoppingItem];
type Found = Change | ['edit', ShoppingItem];

export type SecondLookOptions = {
  way: Way;
  /** How many items the server has, and how many are ticked. */
  counts: () => Promise<[number, number]>;
  /** The server's sum of changes by hand. Failing, the counts still do their work. */
  edits: () => Promise<number>;
  /** The server's whole list. */
  read: () => Promise<unknown[]>;
  /** The items this phone has a change to that is not yet sent. */
  sending: () => ReadonlySet<string>;
  mine: () => Mine;
  /** What is shown has changed: ask `merge` again. */
  changed: () => void;
  /** A look showed what the listener had not brought: said once for each start. */
  missed: (way: Way, seconds: number) => void;
  /** The listener still differs after `SILENT`: said once for each start. */
  silent: () => void;
  failed: (thrown: unknown) => void;
  /** What a look has just changed on the screen, for the timing (lib/shopping/timing.ts). */
  found?: (changes: Change[]) => void;
};

/** What a look tells apart. `edits` alone is not enough: a change made here on a row the listener never caught up with counts up from there. */
const state = (item: ShoppingItem | null | undefined) => (item ? JSON.stringify([item.done, item.edits ?? 0, item.name, item.aisle, item.typed, item.removed]) : 'gone');
/** Whether this is an earlier state of the item than `other`: `edits` only ever goes up. */
const behind = (item: Partial<ShoppingItem> | undefined, other: ShoppingItem | null | undefined) => !!item && !!other && (item.edits ?? 0) < (other.edits ?? 0);
const byId = (items: readonly ShoppingItem[]) => new Map(items.map(item => [item.id, item]));

export function secondLook({ way, counts, edits, read, sending, mine, changed, missed, silent, failed, found: tellFound }: SecondLookOptions) {
  /** The listener's rows. */
  let listed = new Map<string, ShoppingItem>();
  /** Where the last read differed from the listener: the server's row, or null for a removed one. */
  const over = new Map<string, ShoppingItem | null>();
  /** What was already sent from here when that read was made: the read knows better. */
  let sent: Mine = new Map();
  let was: ReadonlySet<string> = new Set();
  /** The items this phone has been changing at any time since the look under way began. */
  let busy = new Set<string>();
  /** Goes up when the listener says something of the other person's, so that an older answer is dropped. */
  let version = 0;
  /** Goes up when the looks stop, so that a late answer is dropped. */
  let round = 0;
  let began = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  /** The next look is a read of the whole list. */
  let whole = true;
  /** The listener has spoken while a read differed from it: look once more, however late. */
  let confirm = false;
  let answered = false;
  /** Nothing from the server since the list started or came back: what the next read finds may have been there before. */
  let first = true;
  let reading = false;
  /** The disagreement the last read left, as its own counts and the screen's after it: not read for twice. */
  let readFor = '';
  const told = new Set<'missed' | 'silent' | 'failed'>();
  /** Looks that have failed since the list started or came back. */
  let failures = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const stopLooking = () => {
    round += 1;
    clearTimeout(next);
    timers.forEach(clearTimeout);
    timers.clear();
  };

  /**
   * Whether the listener's row never caught up with what was last read, or with what a change made
   * here was made on. Such a row counts up from where the listener stood, so it does not pass for news.
   */
  function lags(id: string, item: ShoppingItem | undefined, done: Mine, row = over.get(id)): boolean {
    const here = done.get(id);
    return behind(item, row) || !!row && here !== 'removed' && behind(item, here as ShoppingItem | undefined);
  }

  /** What the list shows. */
  function merge(): ShoppingItem[] {
    const done = mine();
    const still = sending();
    const rows = new Map(listed);
    for (const [id, row] of over) {
      if (still.has(id) && listed.has(id) && !lags(id, listed.get(id), done)) continue;
      const here = still.has(id) || done.get(id) !== sent.get(id) ? done.get(id) : undefined;
      if (!row || here === 'removed') rows.delete(id);
      // A name given here before the row last read was made gives way to it; a tick or un-tick does not.
      else rows.set(id, behind(here, row) ? { ...row, done: here?.done ?? row.done } : { ...row, ...here });
    }
    return [...rows.values()];
  }

  const editsIn = (items: readonly ShoppingItem[]) => items.reduce((sum, item) => sum + (item.edits ?? 0), 0);
  const totals = (items: readonly ShoppingItem[]) => `${items.length} ${items.filter(item => item.done).length} ${editsIn(items)}`;
  /** One failed look means nothing, as a reload cuts one off: the second is told. */
  function count(lost: { thrown: unknown } | undefined) {
    if (!lost || ++failures < 2 || told.has('failed')) return;
    told.add('failed');
    failed(lost.thrown);
  }
  /** One request, out of time by its own clock: on a weak signal a look makes two slow ones. */
  function one<T>(request: Promise<T>, patience = PATIENCE): Promise<T> {
    let given: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([request, new Promise<never>((_, reject) => {
      given = setTimeout(() => reject(Object.assign(new Error('the second look had no answer'), { name: 'TimeoutError' })), patience);
    })]).finally(() => clearTimeout(given));
  }

  async function look(full: boolean) {
    if (reading || !navigator.onLine) return;
    reading = true;
    const asked = round;
    const heard = version;
    // What was being sent when this look was asked, and what had been done here and sent by then.
    busy = new Set(sending());
    const sentThen = new Map([...mine()].filter(([id]) => !busy.has(id)));
    /** The first request of this look that failed. */
    let lost: { thrown: unknown } | undefined;
    try {
      // Counts mean nothing while this phone is sending: then the whole list is read.
      if (!full && !whole && !busy.size) {
        const summed = one(edits()).catch(thrown => {
          lost ??= { thrown };
          return null;
        });
        const counted = (await one(counts())).join(' ');
        // Counts that newly differ say enough: the list is read without waiting for the sum.
        const plain = !sending().size && !totals(merge()).startsWith(`${counted} `) && !readFor.startsWith(`${counted} `);
        const edited = plain ? null : await summed;
        // The looks have stopped meanwhile, as on a list put away: nothing more is asked.
        if (asked !== round) return;
        if (!sending().size) {
          const rows = merge();
          const shown = totals(rows);
          // Without the sum, as the counts alone would have it.
          const there = `${counted} ${edited ?? editsIn(rows)}`;
          if (there === shown) readFor = '';
          if (there === shown || `${there} ${shown}` === readFor) return;
        }
      }
      const answer = await one(read(), READING);
      if (asked !== round || heard !== version) return;
      const still = sending();
      take(answer.filter(isShoppingItem), sentThen);
      // Something of this phone's was on its way meanwhile: what the screen counts will change, so read for it again.
      readFor = busy.size || still.size ? '' : `${totals(answer as ShoppingItem[])} ${totals(merge())}`;
    } catch (thrown) {
      // Counts may go on failing where a read gets through: the next look reads the list.
      if (asked === round) whole = true;
      lost ??= { thrown };
    } finally {
      reading = false;
      if (asked === round) count(lost);
    }
  }

  /** Shows a read of the whole list. */
  function take(items: ShoppingItem[], sentThen: Mine) {
    const before = byId(merge());
    const still = sending();
    const done = mine();
    // So only an add made since that start is timed, and a miss is counted from the start.
    const asItWas = first;
    first = false;
    sent = sentThen;
    // The read is newer than any send settled before it: the listener's word on those is not awaited.
    was = new Set([...was].filter(id => still.has(id)));
    const server = byId(items);
    over.clear();
    for (const id of new Set([...server.keys(), ...listed.keys()])) {
      // What this phone has been changing stays as it has it: the answer may be from before. Not where
      // the read is further on than the listener's row: then `merge` lays this phone's change over it.
      const row = listed.get(id);
      if ((still.has(id) || busy.has(id)) && (row || done.get(id) === 'removed') && !lags(id, row, done, server.get(id))) continue;
      if (state(server.get(id)) !== state(row)) over.set(id, server.get(id) ?? null);
    }
    whole = false;
    answered = true;
    changed();
    const after = byId(merge());
    const changes = [...over.keys()].flatMap((id): Found[] => {
      const [old, now] = [before.get(id), after.get(id)];
      if (state(old) === state(now)) return [];
      // A removal from a line's menu keeps the item; its Undo, like any change by hand, is not timed.
      const kind = !old ? 'add' : !now || now.removed && !old.removed ? 'remove' : old.removed || old.done === now.done ? 'edit' : now.done ? 'tick' : 'untick';
      return [[kind, (now ?? old)!]];
    });
    if (!changes.length) return;
    // A change by hand is not timed (lib/shopping/timing.ts).
    const timed = changes.filter((found): found is Change => found[0] !== 'edit' && (!asItWas || found[0] === 'add' && Date.parse(found[1].createdAt) >= began));
    if (timed.length) tellFound?.(timed);
    const timer = setTimeout(() => {
      timers.delete(timer);
      const unheard = changes.filter(([, item]) => over.has(item.id));
      if (!unheard.length || told.has('missed')) return;
      told.add('missed');
      const added = asItWas ? [] : unheard.filter(([change]) => change === 'add').map(([, item]) => Date.parse(item.createdAt) || Date.now());
      missed(way, Math.min(100_000, Math.max(0, Math.round((Date.now() - (added.length ? Math.min(...added) : began)) / 1000))));
    }, GRACE);
    timers.add(timer);
  }

  function tick() {
    if (document.visibilityState === 'hidden' || !navigator.onLine) return;
    const gone = Date.now() - began;
    if (gone >= FOR && !over.size && !confirm && !reading) return;
    confirm = false;
    next = setTimeout(tick, gone < FOR ? EVERY : gone < SILENT ? AFTER : THEN);
    if (gone >= SILENT && over.size && !told.has('silent')) {
      told.add('silent');
      silent();
    }
    void look(gone >= FOR);
  }

  function start(after: number) {
    stopLooking();
    told.clear();
    failures = 0;
    whole = true;
    first = true;
    confirm = false;
    began = Date.now();
    if (document.visibilityState !== 'hidden') next = setTimeout(tick, after);
  }

  const stopPausing = onInterrupted(stopLooking);
  const stopWaiting = onReturned(() => {
    way = 'return';
    start(0);
  });
  start(EVERY);

  return {
    /** Each answer of the listener's. `stale` is a kept copy. */
    heard(items: readonly ShoppingItem[], stale: boolean) {
      answered = true;
      const now = byId(items);
      const still = sending();
      const differed = over.size > 0;
      const done = mine();
      let news = false;
      for (const id of new Set([...listed.keys(), ...now.keys(), ...was])) {
        const item = now.get(id);
        const said = state(listed.get(id)) !== state(item);
        if (still.has(id)) busy.add(id);
        if (said) {
          if (!still.has(id)) version += 1;
          // A change made here, laid over a row this listener never caught up with, brings that row back.
          if (!lags(id, item, done)) over.delete(id);
          news ||= !still.has(id);
        }
        // What this phone has now sent, it speaks for: no older read lies over that. Only for a row it has or had.
        if (was.has(id) && !still.has(id) && (listed.has(id) || item) && !lags(id, item, done)) over.delete(id);
      }
      listed = now;
      was = still;
      if (stale) return;
      // It has brought the server's list since the start, so what a read finds now changed while this one looked.
      first = false;
      // Opening, the listener's own answer from the server stands for the first read.
      if (way !== 'return') whole = false;
      // It is current again: one fresh read says what is still different.
      if (news && differed) {
        whole = true;
        confirm = true;
        if (Date.now() - began >= FOR) {
          clearTimeout(next);
          next = setTimeout(tick, 0);
        }
      }
    },
    merge,
    /** Whether there is a list to show: the listener's or a read's. */
    shows: () => answered,
    stop() {
      stopLooking();
      stopPausing();
      stopWaiting();
    },
  };
}
