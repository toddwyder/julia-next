// The household's shopping list: one Firestore document per item at shopping/{id}. Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, getDocFromServer, onSnapshot, setDoc, updateDoc, type Firestore } from 'firebase/firestore';

import { isShoppingItem } from './list.ts';
import type { ShoppingSource } from './source.ts';

export function householdShopping(db: Firestore): ShoppingSource {
  const at = (id: string) => doc(db, 'shopping', id);
  return {
    shared: true,
    subscribe: listener => onSnapshot(
      collection(db, 'shopping'),
      { includeMetadataChanges: true },
      snapshot => listener.items(snapshot.docs.map(stored => stored.data()).filter(isShoppingItem), snapshot.metadata.fromCache),
      () => listener.error(),
    ),
    add: item => setDoc(at(item.id), item),
    setDone: (item, done) => {
      // Un-ticking writes the whole item, so one the other phone has cleared meanwhile comes back,
      // even if this page is gone before the write is sent.
      if (!done) return setDoc(at(item.id), { ...item, done });
      return updateDoc(at(item.id), { done }).catch(async thrown => {
        // Ticked here after the other phone cleared it: nothing is lost. The refusal does not say
        // that (firestore.rules judges a write to a missing item as a new one), so ask.
        if ((await getDocFromServer(at(item.id))).exists()) throw thrown;
      });
    },
    remove: id => deleteDoc(at(id)),
  };
}
