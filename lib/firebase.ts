import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';

/** The browser's one Firebase app, its sign-in and its database. */
export function household() {
  if (getApps().length) return { auth: getAuth(), db: getFirestore() };
  if (!FIREBASE_WEB_CONFIG) throw new Error('The household library is not set up yet.');
  const app = initializeApp(FIREBASE_WEB_CONFIG);
  const auth = getAuth(app);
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
