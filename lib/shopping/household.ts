// The household's shopping list: one Firestore document per item at shopping/{id} (the test
// household's at testShopping/{id}). Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, getDocFromCache, getDocFromServer, onSnapshot, setDoc, updateDoc, waitForPendingWrites, type Firestore } from 'firebase/firestore';

import { isStandard, readOrder } from './aisle-order.ts';
import { freshList } from './fresh-list.ts';
import { isKeepStatus, type KeepStatus } from './keep.ts';
import { isShoppingItem, type ShoppingItem } from './list.ts';
import { aisleMemory, correction } from './memory.ts';
import { isStapleRecord, oldestStapleFirst, type ShoppingFailure, type ShoppingSource } from './source.ts';
import { arrivals, onReturned, timeWrite, type Half } from './slow.ts';
import { forgetChanges, latestChanges, leftovers, refusedChanges, tickRefused, tracked, writeLost, type Op } from './unsent.ts';

const REPORTED: Record<Op, ShoppingFailure> = { add: 'shopping-add', tick: 'shopping-tick', undo: 'shopping-undo', clear: 'shopping-clear' };
let checking = false;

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
    const held = new Map(await Promise.all([...new Set(changes.map(change => change.id))].map(async id => {
      const stored = (await getDocFromServer(doc(db, from, id))).data();
      return [id, stored ? { done: Boolean(stored.done) } : null] as const;
    })));
    forgetChanges(store, changes);
    for (const op of new Set(refusedChanges(changes, id => held.get(id) ?? null))) report(REPORTED[op], { code: 'not-applied' });
  } catch (thrown) {
    // With no signal the notes stay for the next try. A refused read will not get better.
    if ((thrown as { code?: string }).code !== 'permission-denied') return;
    forgetChanges(store, leftovers(store, uid));
    report('shopping-sync', thrown);
  } finally {
    checking = false;
  }
}

export function householdShopping(db: Firestore, uid: string, report: ShoppingSource['report'], from = 'shopping', staplesFrom = 'staples', aislesFrom = 'aisles', orderFrom = 'aisleOrder', slow: (half: Half, seconds: number) => void = () => {}): ShoppingSource {
  /** Only the real household has a Keep list (scripts/keep-sync.ts). */
  const keep = from === 'shopping' ? doc(db, 'keepSync', 'status') : null;
  const at = (id: string) => doc(db, from, id);
  /** The household's one aisle order. No document means the standard order. */
  const walked = doc(db, orderFrom, 'household');
  /** Notes the change until it settles. Reports a refused write, and leaves it refused for the screen to say. */
  const told = (op: Op, id: string, write: () => Promise<void>, item?: ShoppingItem) => {
    const written = tracked(window.localStorage, uid, id, op, write, thrown => report(REPORTED[op], thrown), item);
    timeWrite(written, seconds => slow('sending', seconds));
    return written;
  };
  const changing = latestChanges();
  /** Reports a refused staple, aisle or aisle order change. A database that has stopped working throws at once. */
  const reported = async (action: ShoppingFailure, write: () => Promise<void>) => {
    try {
      await write();
    } catch (thrown) {
      report(action, thrown);
      throw thrown;
    }
  };
  return {
    shared: true,
    report,
    subscribe: listener => {
      const watch = arrivals();
      const stopWaiting = onReturned(watch.restart);
      const list = freshList(db, from, thrown => report('shopping-sync', thrown));
      const stop = onSnapshot(
        list.query,
        { includeMetadataChanges: true },
        snapshot => {
          const items = snapshot.docs.map(stored => stored.data()).filter(isShoppingItem);
          for (const seconds of watch.hear(items)) if (document.visibilityState === 'visible') slow('hearing', seconds);
          listener.items(items, snapshot.metadata.fromCache);
        },
        thrown => {
          report('shopping-sync', thrown);
          listener.error();
        },
      );
      return () => {
        stopWaiting();
        stop();
        list.release();
      };
    },
    add: item => told('add', item.id, () => setDoc(at(item.id), item), item),
    setDone: (item, done) => {
      const superseded = changing(item.id);
      // Un-ticking writes the whole item, so one the other phone has cleared meanwhile comes back,
      // even if this page is gone before the write is sent.
      if (!done) return told('undo', item.id, () => setDoc(at(item.id), { ...item, done }));
      return told('tick', item.id, () => updateDoc(at(item.id), { done }).catch(thrown =>
        tickRefused(thrown, superseded, async () => (await getDocFromServer(at(item.id))).exists())));
    },
    remove: id => told('clear', id, () => deleteDoc(at(id)).catch(async thrown => {
      // Un-ticked on the other phone meanwhile: keeping it is what the rules are for.
      if ((await getDocFromServer(at(id))).data()?.done !== false) throw thrown;
    })),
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
