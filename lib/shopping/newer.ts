// The list's items added after a moment, by a plain request of its own (firebase/firestore/lite),
// which shares nothing with the listener (lib/shopping/second-look.ts). Loaded at the first look, so
// that opening the list does not wait for it.
import type { FirebaseApp } from 'firebase/app';

import { EMULATED, EMULATOR } from '../firebase-project.ts';

let connected = false;

export async function newerItems(app: FirebaseApp, from: string, since: string): Promise<unknown[]> {
  const { collection, connectFirestoreEmulator, getDocs, getFirestore, query, where } = await import('firebase/firestore/lite');
  const db = getFirestore(app);
  if (EMULATED && !connected) {
    const [host, port] = EMULATOR.firestoreHost.split(':');
    connectFirestoreEmulator(db, host, Number(port));
    connected = true;
  }
  const found = await getDocs(query(collection(db, from), where('createdAt', '>', since)));
  return found.docs.map(stored => stored.data());
}
