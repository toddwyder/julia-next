// The household's shopping list: one Firestore document per item at shopping/{id}. Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, getDocFromServer, onSnapshot, setDoc, updateDoc, waitForPendingWrites, type Firestore } from 'firebase/firestore';

import { isShoppingItem } from './list.ts';
import type { ShoppingFailure, ShoppingSource } from './source.ts';
import { forgetChanges, leftovers, noteChange, refusedChanges, type Op } from './unsent.ts';

const REPORTED: Record<Op, ShoppingFailure> = { add: 'shopping-add', tick: 'shopping-tick', undo: 'shopping-undo', clear: 'shopping-clear' };
let checking = false;

/**
 * Reports the changes of an earlier page that the household refused. Waits, with no signal
 * too, until the queued writes have been answered.
 */
export async function checkUnsent(db: Firestore, store: Storage, uid: string, report: ShoppingSource['report']) {
  if (checking || !leftovers(store, uid).length) return;
  checking = true;
  try {
    await waitForPendingWrites(db);
    const changes = leftovers(store, uid);
    const held = new Map(await Promise.all([...new Set(changes.map(change => change.id))].map(async id => {
      const stored = (await getDocFromServer(doc(db, 'shopping', id))).data();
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

export function householdShopping(db: Firestore, uid: string, report: ShoppingSource['report']): ShoppingSource {
  const at = (id: string) => doc(db, 'shopping', id);
  /** Notes the change until it settles. Reports a refused write, and leaves it refused for the screen to say. */
  const told = (op: Op, id: string, write: () => Promise<void>) => {
    const settled = noteChange(window.localStorage, uid, id, op);
    let written: Promise<void>;
    try {
      written = write();
    } catch (thrown) {
      // A database that has stopped working throws at once, where a refused write rejects.
      written = Promise.reject(thrown);
    }
    return written.then(settled, thrown => {
      settled();
      report(REPORTED[op], thrown);
      throw thrown;
    });
  };
  return {
    shared: true,
    report,
    subscribe: listener => onSnapshot(
      collection(db, 'shopping'),
      { includeMetadataChanges: true },
      snapshot => listener.items(snapshot.docs.map(stored => stored.data()).filter(isShoppingItem), snapshot.metadata.fromCache),
      thrown => {
        report('shopping-sync', thrown);
        listener.error();
      },
    ),
    add: item => told('add', item.id, () => setDoc(at(item.id), item)),
    setDone: (item, done) => {
      // Un-ticking writes the whole item, so one the other phone has cleared meanwhile comes back,
      // even if this page is gone before the write is sent.
      if (!done) return told('undo', item.id, () => setDoc(at(item.id), { ...item, done }));
      return told('tick', item.id, () => updateDoc(at(item.id), { done }).catch(async thrown => {
        // Ticked here after the other phone cleared it: nothing is lost. The refusal does not say
        // that (firestore.rules judges a write to a missing item as a new one), so ask.
        if ((await getDocFromServer(at(item.id))).exists()) throw thrown;
      }));
    },
    remove: id => told('clear', id, () => deleteDoc(at(id)).catch(async thrown => {
      // Un-ticked on the other phone meanwhile: keeping it is what the rules are for.
      if ((await getDocFromServer(at(id))).data()?.done !== false) throw thrown;
    })),
  };
}
