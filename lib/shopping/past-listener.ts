// The list as the server has it, by plain requests of their own (firebase/firestore/lite), which
// share nothing with the listener (lib/shopping/second-look.ts). Loaded at the first look, so that
// opening the list does not wait for it.
import type { FirebaseApp } from 'firebase/app';

import { EMULATED, EMULATOR } from '../firebase-project.ts';

let connected = false;

async function past(app: FirebaseApp) {
  const lite = await import('firebase/firestore/lite');
  const db = lite.getFirestore(app);
  if (EMULATED && !connected) {
    const [host, port] = EMULATOR.firestoreHost.split(':');
    lite.connectFirestoreEmulator(db, host, Number(port));
    connected = true;
  }
  return { ...lite, db };
}

/** How many items there are, and how many of them are ticked. Counting costs one read each. */
export async function itemCounts(app: FirebaseApp, from: string): Promise<[number, number]> {
  const { collection, db, getCount, query, where } = await past(app);
  const all = collection(db, from);
  const [there, ticked] = await Promise.all([getCount(all), getCount(query(all, where('done', '==', true)))]);
  return [there.data().count, ticked.data().count];
}

export async function allItems(app: FirebaseApp, from: string): Promise<unknown[]> {
  const { collection, db, getDocs } = await past(app);
  return (await getDocs(collection(db, from))).docs.map(stored => stored.data());
}

/** How many changes by hand the items have had between them. Both counts stay equal through one. */
export async function editCount(app: FirebaseApp, from: string): Promise<number> {
  const { collection, db, getAggregate, sum } = await past(app);
  // On its own: summed in one query with a count, only items that have the field would be counted.
  return (await getAggregate(collection(db, from), { edits: sum('edits') })).data().edits;
}
