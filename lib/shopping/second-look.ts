// A second look at the shopping list, beside its listener (JUL-513). A phone that has just opened
// its list can hear nothing from the listener for half a minute though the server has the change,
// while a plain request gets through. So a few times in those seconds the list asks by such a request
// for what is newer than it shows, and adds what the listener has not brought.
//
// It only adds rows. An item the listener has shown is the listener's from then on, and one ticked or
// removed here stays ticked or removed. The other member's ticks and removals of items already shown
// carry no mark to ask for, so they still wait for the listener.
import { isShoppingItem, type ShoppingItem } from './list.ts';
import { onInterrupted, onReturned } from './slow.ts';

/** When to look, after the list starts listening and after it comes back into view. */
export const LOOKS = [5_000, 10_000, 17_000, 25_000];
/** How long the listener gets to bring what a look found, before the row is added and told of. */
export const GRACE = 1_000;
/** How long a look waits for an answer. */
export const PATIENCE = 8_000;
/** Allows for the two phones' clocks, by asking from a little before the newest item shown. */
const MARGIN = 10_000;
/** Where nothing is shown: how far before the list was opened to ask from. */
const EMPTY_MARGIN = 60_000;

/** How this list started: a browser that never had it open, a later open or reload, or a return to view. */
export type Way = 'first' | 'open' | 'return';

/** What was done here to an item: ticked, un-ticked or removed. */
export type Mine = ReadonlyMap<string, boolean | 'removed'>;

export type SecondLookOptions = {
  way: Way;
  /** The items added after `since`, read past the listener. */
  read: (since: string) => Promise<unknown[]>;
  mine: () => Mine;
  /** The rows this adds have changed: ask `merge` again. */
  changed: () => void;
  /** A look added what the listener had not brought: said once for each start. */
  missed: (way: Way, seconds: number) => void;
  failed: (thrown: unknown) => void;
  /** The rows this has just added, for the timing (lib/shopping/timing.ts). */
  found?: (items: ShoppingItem[]) => void;
};

export function secondLook({ way, read, mine, changed, missed, failed, found: tellFound }: SecondLookOptions) {
  const began = Date.now();
  /** Every item the listener has shown. */
  const seen = new Set<string>();
  const added = new Map<string, ShoppingItem>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let newest = '';
  let answered = false;
  let reading = false;
  /** Goes up when the looks stop, so that a late answer is dropped. */
  let round = 0;
  let toldMissed = false;
  let toldFailed = false;

  const later = (run: () => void, after: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, after);
    timers.add(timer);
  };
  const stopLooking = () => {
    round += 1;
    timers.forEach(clearTimeout);
    timers.clear();
  };
  const wanted = (item: ShoppingItem) => !seen.has(item.id) && mine().get(item.id) !== 'removed';

  async function look() {
    // Before the listener's first answer there is no list to add to.
    if (reading || !answered || !navigator.onLine) return;
    reading = true;
    const asked = round;
    const since = new Date(newest ? Date.parse(newest) - MARGIN : began - EMPTY_MARGIN).toISOString();
    let given: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([read(since), new Promise<never>((_, reject) => {
        given = setTimeout(() => reject(Object.assign(new Error('the second look had no answer'), { name: 'TimeoutError' })), PATIENCE);
      })]);
      if (asked !== round) return;
      const found = new Map(answer.filter(isShoppingItem).map(item => [item.id, item]));
      // A row added earlier that the server no longer has was removed by the other member.
      let dropped = false;
      for (const [id, item] of added) {
        const now = found.get(id);
        if (now) added.set(id, now);
        else if (item.createdAt > since) dropped = added.delete(id);
      }
      if (dropped || [...added.keys()].some(id => found.has(id))) changed();
      const unheard = [...found.values()].filter(item => wanted(item) && !added.has(item.id));
      if (unheard.length) later(() => add(unheard), GRACE);
    } catch (thrown) {
      if (asked === round && !toldFailed) {
        toldFailed = true;
        failed(thrown);
      }
    } finally {
      clearTimeout(given);
      reading = false;
    }
  }

  function add(unheard: ShoppingItem[]) {
    const still = unheard.filter(wanted);
    if (!still.length) return;
    for (const item of still) added.set(item.id, item);
    changed();
    tellFound?.(still);
    if (toldMissed) return;
    toldMissed = true;
    const oldest = Math.min(...still.map(item => Date.parse(item.createdAt) || Date.now()));
    missed(way, Math.min(100_000, Math.max(0, Math.round((Date.now() - oldest) / 1000))));
  }

  function start() {
    stopLooking();
    toldMissed = false;
    toldFailed = false;
    if (document.visibilityState === 'hidden') return;
    for (const after of LOOKS) later(() => void look(), after);
  }

  const stopPausing = onInterrupted(stopLooking);
  const stopWaiting = onReturned(() => {
    way = 'return';
    start();
  });
  start();

  return {
    /** What the list shows: what the listener brought, and the rows added that it has not. */
    merge(listed: ShoppingItem[]): ShoppingItem[] {
      answered = true;
      for (const item of listed) {
        seen.add(item.id);
        added.delete(item.id);
        if (item.createdAt > newest) newest = item.createdAt;
      }
      const done = mine();
      return [...listed, ...[...added.values()].flatMap(item => {
        const here = done.get(item.id);
        if (here === 'removed') return [];
        return [here === undefined ? item : { ...item, done: here }];
      })];
    },
    stop() {
      stopLooking();
      stopPausing();
      stopWaiting();
    },
  };
}
