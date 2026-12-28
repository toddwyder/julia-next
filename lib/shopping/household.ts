// The household's shopping list: one Firestore document per item at shopping/{id}. Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, getDocFromServer, onSnapshot, setDoc, updateDoc, type Firestore } from 'firebase/firestore';

import { isShoppingItem } from './list.ts';
import type { ShoppingFailure, ShoppingSource } from './source.ts';

export function householdShopping(db: Firestore, report: ShoppingSource['report']): ShoppingSource {
  const at = (id: string) => doc(db, 'shopping', id);
  /** Reports a refused write, and leaves it refused for the screen to say. */
  const told = (action: ShoppingFailure, write: Promise<void>) => write.catch(thrown => {
    report(action, thrown);
    throw thrown;
  });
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
    add: item => told('shopping-add', setDoc(at(item.id), item)),
    setDone: (item, done) => {
      // Un-ticking writes the whole item, so one the other phone has cleared meanwhile comes back,
      // even if this page is gone before the write is sent.
      if (!done) return told('shopping-undo', setDoc(at(item.id), { ...item, done }));
      return told('shopping-tick', updateDoc(at(item.id), { done }).catch(async thrown => {
        // Ticked here after the other phone cleared it: nothing is lost. The refusal does not say
        // that (firestore.rules judges a write to a missing item as a new one), so ask.
        if ((await getDocFromServer(at(item.id))).exists()) throw thrown;
      }));
    },
    remove: id => told('shopping-clear', deleteDoc(at(id)).catch(async thrown => {
      // Un-ticked on the other phone meanwhile: keeping it is what the rules are for.
      if ((await getDocFromServer(at(id))).data()?.done !== false) throw thrown;
    })),
  };
}
