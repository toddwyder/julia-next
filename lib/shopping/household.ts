// The household's shopping list: one Firestore document per item at shopping/{id}. Plain writes,
// never transactions, which fail offline; Firestore queues these and sends them later.
import { collection, deleteDoc, doc, onSnapshot, setDoc, updateDoc, type Firestore } from 'firebase/firestore';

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
    setDone: (id, done) => updateDoc(at(id), { done }),
    remove: id => deleteDoc(at(id)),
  };
}
