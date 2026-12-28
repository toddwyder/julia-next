import { getApps, initializeApp, onLog } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { clearIndexedDbPersistence, connectFirestoreEmulator, getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, terminate } from 'firebase/firestore';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';

let inMemory = false;
const memoryListeners = new Set<() => void>();

/**
 * Calls back if this device would not keep the database, so that changes made with no signal
 * are lost on a reload. Firestore says so only in its own log.
 */
export function onMemoryFallback(listener: () => void): () => void {
  if (inMemory) listener();
  else memoryListeners.add(listener);
  return () => { memoryListeners.delete(listener); };
}

/** The browser's one Firebase app, its sign-in and its database. */
export function household() {
  if (getApps().length) return { auth: getAuth(), db: getFirestore() };
  if (!FIREBASE_WEB_CONFIG) throw new Error('The household library is not set up yet.');
  const app = initializeApp(FIREBASE_WEB_CONFIG);
  const auth = getAuth(app);
  onLog(({ message }) => {
    if (!message.includes('Falling back to memory cache')) return;
    inMemory = true;
    memoryListeners.forEach(listener => listener());
    memoryListeners.clear();
  }, { level: 'warn' });
  // Kept on the device, so the shopping list is readable with no signal and what is written there
  // is still sent after a reload.
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (EMULATED) {
    connectAuthEmulator(auth, `http://${EMULATOR.authHost}`, { disableWarnings: true });
    const [host, port] = EMULATOR.firestoreHost.split(':');
    connectFirestoreEmulator(db, host, Number(port));
  }
  return { auth, db };
}

/**
 * Removes the copy of the household's data this device kept, along with anything not yet sent.
 * The database is unusable afterwards, so the caller reloads the page.
 */
export async function forgetDevice(): Promise<unknown> {
  const { db } = household();
  await terminate(db);
  // Refused while another tab still holds the copy. The gate does not rely on this to keep anyone out.
  return clearIndexedDbPersistence(db).then(() => null, thrown => thrown);
}
