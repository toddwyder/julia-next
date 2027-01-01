// The household's shopping list: one Firestore document per item at shopping/{id} (the test
// household's at testShopping/{id}). Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, getDocFromCache, getDocFromServer, increment, onSnapshot, setDoc, updateDoc, waitForPendingWrites, type Firestore } from 'firebase/firestore';

import { isStandard, readOrder } from './aisle-order.ts';
import { freshList } from './fresh-list.ts';
import { isKeepStatus, type KeepStatus } from './keep.ts';
import { isShoppingItem, type ShoppingItem } from './list.ts';
import { aisleMemory, correction } from './memory.ts';
import { isStapleRecord, oldestStapleFirst, type ShoppingFailure, type ShoppingSource } from './source.ts';
import { secondLook, type Mine, type Way } from './second-look.ts';
import { arrivals, onReturned, timeWrite, type Half } from './slow.ts';
import type { ShoppingTiming } from './timing.ts';
import { forgetChanges, latestChanges, leftovers, refusedChanges, resendLost, tickRefused, tracked, writeLost, type ByHand, type Op } from './unsent.ts';

const REPORTED: Record<Op, ShoppingFailure> = { add: 'shopping-add', tick: 'shopping-tick', undo: 'shopping-undo', clear: 'shopping-clear', edit: 'shopping-edit', remove: 'shopping-remove', restore: 'shopping-remove' };
const TIMED = { add: 'add', tick: 'tick', undo: 'untick', clear: 'remove', remove: 'remove' } as const;
let checking = false;
const OPENED = 'julia.shopping-opened';

/** What the list's second look is made of (lib/shopping/second-look.ts). */
export type Guard = {
  /** The items of `from` on the server, counted and read past the listener. */
  counts: (from: string) => Promise<[number, number]>;
  edits: (from: string) => Promise<number>;
  read: (from: string) => Promise<unknown[]>;
  /** A look showed what the listener had not brought. */
  missed: (way: Way, seconds: number) => void;
};

/** Whether this browser has had the list open before, and notes that it now has. */
function opening(store: Storage): Way {
  try {
    const before = store.getItem(OPENED);
    store.setItem(OPENED, '1');
    return before ? 'open' : 'first';
  } catch {
    // unreported: a browser that denies storage counts as one that had it open
    return 'open';
  }
}

/**
 * Sends what an earlier page was left too soon to queue, then reports its changes that the
 * household refused. The report waits, with no signal too, until the queued writes are answered.
 */
export async function checkUnsent(db: Firestore, store: Storage, uid: string, report: ShoppingSource['report'], from = 'shopping') {
  if (checking || !leftovers(store, uid).length) return;
  checking = true;
  try {
    await writeLost(leftovers(store, uid), id => getDocFromCache(doc(db, from, id)), item => {
      // unreported: a refused one is missing below, and reported there
      setDoc(doc(db, from, item.id), item).catch(() => {});
    });
    await waitForPendingWrites(db);
    const changes = leftovers(store, uid);
    const stored = async (id: string) => (await getDocFromServer(doc(db, from, id))).data();
    const held = new Map(await Promise.all([...new Set(changes.map(change => change.id))].map(async id => [id, await stored(id)] as const)));
    // An Undo puts back what a Clear completed has meanwhile deleted, also after a reload.
    for (const { id, op, item } of changes) {
      if ((op !== 'undo' && op !== 'restore') || !item || held.get(id)) continue;
      // unreported: a refused one is missing below, and reported there
      await setDoc(doc(db, from, id), item).catch(() => {});
      held.set(id, await stored(id));
    }
    const lost = await resendLost(changes, id => held.get(id), (id, fields) => updateDoc(doc(db, from, id), { ...fields, edits: increment(1) }));
    forgetChanges(store, changes);
    const ticks = refusedChanges(changes, id => {
      const row = held.get(id);
      return row ? { done: Boolean(row.done) } : null;
    });
    for (const op of new Set([...lost, ...ticks])) report(REPORTED[op], { code: 'not-applied' });
  } catch (thrown) {
    // With no signal the notes stay for the next try. A refused read will not get better.
    if ((thrown as { code?: string }).code !== 'permission-denied') return;
    forgetChanges(store, leftovers(store, uid));
    report('shopping-sync', thrown);
  } finally {
    checking = false;
  }
}

export function householdShopping(db: Firestore, uid: string, report: ShoppingSource['report'], from = 'shopping', staplesFrom = 'staples', aislesFrom = 'aisles', orderFrom = 'aisleOrder', slow: (half: Half, seconds: number) => void = () => {}, guard?: Guard, timing?: ShoppingTiming): ShoppingSource {
  /** Only the real household has a Keep list (scripts/keep-sync.ts). */
  const keep = from === 'shopping' ? doc(db, 'keepSync', 'status') : null;
  const at = (id: string) => doc(db, from, id);
  /** The household's one aisle order. No document means the standard order. */
  const walked = doc(db, orderFrom, 'household');
  /** Notes the change until it settles. Reports a refused write, and leaves it refused for the screen to say. */
  const told = (op: Op, id: string, write: () => Promise<void>, item?: ShoppingItem, createdAt = item?.createdAt, by?: ByHand) => {
    const written = tracked(window.localStorage, uid, id, op, write, thrown => report(REPORTED[op], thrown), item, by);
    timeWrite(written, seconds => slow('sending', seconds));
    // A change by hand, the Undo of a removal and the deleting of what was removed are not timed.
    if (op !== 'edit' && op !== 'restore' && !(op === 'clear' && removed.has(id))) timing?.wrote(TIMED[op], id, written, createdAt);
    return written;
  };
  const changing = latestChanges();
  const there = async (id: string) => (await getDocFromServer(at(id))).exists();
  /** The items seen removed from a line's menu, which nothing shows and Clear completed deletes. */
  const removed = new Map<string, ShoppingItem>();
  const listed = (items: ShoppingItem[]) => items.filter(item => {
    if (!item.removed) {
      removed.delete(item.id);
      return true;
    }
    removed.set(item.id, item);
    return false;
  });
  /** What was ticked, changed or removed on this page, and each open list to show again when that changes. */
  const here = new Map<string, Partial<ShoppingItem> | 'removed'>();
  const shown = new Set<() => void>();
  const showAgain = () => shown.forEach(show => show());
  /** That, and what earlier pages and other tabs have noted and not yet seen settle. */
  const mine = (): Mine => {
    const done = new Map<string, Partial<ShoppingItem> | 'removed'>();
    for (const { id, op, by } of leftovers(window.localStorage, uid, '')) {
      if (op === 'clear') done.set(id, 'removed');
      else if (op === 'tick' || op === 'undo') done.set(id, { done: op === 'tick' });
      else if (op === 'remove' || op === 'restore') done.set(id, { ...by?.fields });
    }
    return new Map([...done, ...here]);
  };
  const doing = (id: string, what: Partial<ShoppingItem> | 'removed', written: Promise<void>) => {
    const before = here.get(id);
    // A new object each time, which tells the second look that it is news. A change by hand says the
    // whole item as the person saw it, so nothing an earlier one here said lies over it.
    here.set(id, what === 'removed' || before === 'removed' || what.edits !== undefined ? what : { ...before, ...what });
    showAgain();
    // unreported: `told` has reported it
    written.catch(() => {
      here.delete(id);
      showAgain();
    });
    return written;
  };
  /** Reports a refused staple, aisle or aisle order change. A database that has stopped working throws at once. */
  const reported = async (action: ShoppingFailure, write: () => Promise<void>) => {
    try {
      await write();
    } catch (thrown) {
      report(action, thrown);
      throw thrown;
    }
  };
  /** Writes only `fields`, and counts them as a change by hand. */
  const byHand = (op: 'edit' | 'remove' | 'restore', item: ShoppingItem, fields: Partial<ShoppingItem>, missing: () => Promise<void> = async () => {}, whole?: ShoppingItem) => {
    const by = { fields, edits: (item.edits ?? 0) + 1 };
    // The item as the person saw it, but for the tick and the removal, which are written only where
    // `fields` says so: otherwise a change made here would lie over the other person's.
    const { done: _, removed: __, ...seen } = item;
    return doing(item.id, { ...seen, ...fields, edits: by.edits }, told(op, item.id, () => updateDoc(at(item.id), { ...fields, edits: increment(1) }).catch(async thrown => {
      // Gone on the other phone meanwhile, and nothing was lost.
      if (await there(item.id)) throw thrown;
      await missing();
    }), whole, item.createdAt, by));
  };
  const remove = (id: string) => doing(id, 'removed', told('clear', id, () => deleteDoc(at(id)).catch(async thrown => {
    // Un-ticked on the other phone meanwhile: keeping it is what the rules are for.
    if ((await getDocFromServer(at(id))).data()?.done !== false) throw thrown;
  })));
  return {
    shared: true,
    report,
    subscribe: listener => {
      const watch = arrivals();
      const stopWaiting = onReturned(watch.restart);
      let last: { items: ShoppingItem[]; stale: boolean } | null = null;
      const way = guard || timing ? opening(window.localStorage) : 'open';
      const timed = timing?.list(way);
      /** The items the listener's last answer showed as not yet sent. */
      let pending = new Set<string>();
      const show = () => {
        if (look ? look.shows() : last) listener.items(listed(look ? look.merge() : last!.items), last?.stale ?? false);
      };
      const look = guard && secondLook({
        way,
        found: timed?.looked,
        counts: () => guard.counts(from),
        edits: () => guard.edits(from),
        read: () => guard.read(from),
        sending: () => new Set([...pending, ...leftovers(window.localStorage, uid, '').map(change => change.id)]),
        mine,
        changed: show,
        missed: guard.missed,
        silent: () => report('shopping-guard', { code: 'silent' }),
        failed: thrown => report('shopping-guard', thrown),
      });
      shown.add(show);
      const stop = onSnapshot(
        freshList(db, from),
        { includeMetadataChanges: true },
        snapshot => {
          const items = snapshot.docs.map(stored => stored.data()).filter(isShoppingItem);
          for (const seconds of watch.hear(items)) if (document.visibilityState === 'visible') slow('hearing', seconds);
          last = { items, stale: snapshot.metadata.fromCache };
          pending = new Set(snapshot.docs.filter(stored => stored.metadata.hasPendingWrites).map(stored => stored.id));
          look?.heard(items, last.stale);
          show();
          timed?.heard(items.filter(item => !item.removed), last.stale, pending);
        },
        thrown => {
          look?.stop();
          timed?.close();
          report('shopping-sync', thrown);
          listener.error();
        },
      );
      return () => {
        shown.delete(show);
        look?.stop();
        timed?.close();
        stopWaiting();
        stop();
      };
    },
    add: item => told('add', item.id, () => setDoc(at(item.id), item), item),
    setDone: (item, done) => {
      const superseded = changing(item.id);
      // Un-ticking writes the tick alone, so a newer name stays. One the other phone has cleared
      // meanwhile is written whole again, by `checkUnsent` if this page is gone before then.
      if (!done) {
        return doing(item.id, { done }, told('undo', item.id, () => updateDoc(at(item.id), { done }).catch(async thrown => {
          if (superseded()) return;
          if (await there(item.id)) throw thrown;
          if (!removed.has(item.id)) await setDoc(at(item.id), { ...item, done });
        }), { ...item, done }, item.createdAt));
      }
      return doing(item.id, { done }, told('tick', item.id, () => updateDoc(at(item.id), { done }).catch(thrown =>
        tickRefused(thrown, superseded, () => there(item.id))), undefined, item.createdAt));
    },
    remove,
    clearRemoved: () => Promise.all([...removed.keys()].map(remove)).then(() => {}),
    change: (item, fields) => byHand('edit', item, fields),
    // Ticked too, so that a phone on the release before shows it under Done.
    removeItem: item => byHand('remove', item, { removed: true, done: true }),
    // On top of the removal, which has counted one change more than the item the person saw.
    restoreItem: item => {
      const back = { ...item, removed: false, done: false };
      return byHand('restore', removed.get(item.id) ?? { ...item, edits: (item.edits ?? 0) + 1 }, { removed: false, done: false }, () => setDoc(at(item.id), back), back);
    },
    subscribeStaples: listener => onSnapshot(
      collection(db, staplesFrom),
      { includeMetadataChanges: true },
      snapshot => listener.staples(oldestStapleFirst(snapshot.docs.map(stored => stored.data()).filter(isStapleRecord)), snapshot.metadata.fromCache),
      thrown => {
        report('shopping-staples', thrown);
        listener.error();
      },
    ),
    addStaple: staple => reported('shopping-staples', () => setDoc(doc(db, staplesFrom, staple.id), staple)),
    removeStaple: id => reported('shopping-staples', () => deleteDoc(doc(db, staplesFrom, id))),
    subscribeAisles: listener => onSnapshot(
      collection(db, aislesFrom),
      snapshot => listener(aisleMemory(snapshot.docs.map(stored => stored.data()))),
      thrown => report('shopping-aisle', thrown),
    ),
    setAisle: (name, aisle) => {
      const kept = correction(name, aisle);
      return reported('shopping-aisle', () => setDoc(doc(db, aislesFrom, kept.id), kept));
    },
    subscribeAisleOrder: listener => onSnapshot(
      walked,
      snapshot => listener(readOrder(snapshot.data()?.order)),
      thrown => report('shopping-aisle-order', thrown),
    ),
    setAisleOrder: order => reported('shopping-aisle-order', () => (isStandard(order) ? deleteDoc(walked) : setDoc(walked, { order }))),
    ...(keep ? {
      subscribeKeep: (listener: (status: KeepStatus | null) => void) => onSnapshot(
        keep,
        { includeMetadataChanges: true },
        snapshot => {
          // A kept copy is out of date until the server answers, so it says nothing while there is a signal.
          if (snapshot.metadata.fromCache && navigator.onLine) return;
          const status = snapshot.data();
          listener(isKeepStatus(status) ? status : null);
        },
        thrown => report('keep-sync', thrown),
      ),
    } : {}),
  };
}
