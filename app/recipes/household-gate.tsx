'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, onSnapshot, type Firestore } from 'firebase/firestore';

import { household } from '../../lib/firebase';
import { FIREBASE_WEB_CONFIG, ON_PROOF_PROJECT } from '../../lib/firebase-project';
import { LIBRARY_KEY, moveBrowserRecipes } from '../../lib/recipes';
import { errorCode, reportRecipeEvent } from '../../lib/report-recipe-event';
import ProofSignIn from './proof-sign-in';
import styles from './recipes.module.css';

const Household = createContext<{ db: Firestore; user: User } | null>(null);

export function useHousehold() {
  return useContext(Household)!;
}

type GateState =
  | { status: 'loading' }
  | { status: 'checking' }
  | { status: 'waiting' }
  | { status: 'signed-out'; error?: string }
  | { status: 'turned-away'; email: string | null }
  | { status: 'unreachable'; error: string }
  | { status: 'member'; db: Firestore; user: User; moveError: string };

// The recipe and shopping screens open only for a Google account on the household
// list. Reading household/members is the check: firestore.rules lets only a member
// read it, so a refused read means this account is not in the household. The copy
// this device kept opens the screens at once, with no signal too, and the server's
// answer follows. Only that refusal signs anyone out.
export default function HouseholdGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ status: 'loading' });
  const signingIn = useRef(false);

  useEffect(() => {
    if (!FIREBASE_WEB_CONFIG) return;
    const { auth, db } = household();
    let stopMembers = () => {};
    const stopAuth = onAuthStateChanged(auth, user => {
      stopMembers();
      if (!user) {
        setState(current => (current.status === 'turned-away' ? current : { status: 'signed-out' }));
        return;
      }
      const freshSignIn = signingIn.current;
      signingIn.current = false;
      setState({ status: 'checking' });
      let current = true;
      let opened = false;
      let confirmed = false;
      let moveError = '';
      const open = () => {
        opened = true;
        setState({ status: 'member', db, user, moveError });
      };
      const stop = onSnapshot(doc(db, 'household', 'members'), { includeMetadataChanges: true }, async snapshot => {
        const listed = snapshot.data()?.emails?.includes(user.email);
        const { fromCache } = snapshot.metadata;
        if (fromCache) {
          if (opened) return;
          // Recipes still in this browser join the library before it is read, unless there is no signal.
          if (listed && !(navigator.onLine && window.localStorage.getItem(LIBRARY_KEY) !== null)) open();
          else if (!snapshot.exists()) setState({ status: 'waiting' });
          return;
        }
        if (confirmed || !listed) return;
        confirmed = true;
        if (freshSignIn) reportRecipeEvent(user, { action: 'sign-in', outcome: 'ok' });
        try {
          const count = await moveBrowserRecipes(db, window.localStorage);
          if (count > 0) reportRecipeEvent(user, { action: 'move', outcome: 'ok', count });
        } catch (thrown) {
          reportRecipeEvent(user, { action: 'move', outcome: 'failed', code: errorCode(thrown) });
          moveError = 'Some recipes saved in this browser could not join the library yet. Julia will try again next time.';
        }
        if (current) open();
      }, async thrown => {
        if (errorCode(thrown) === 'permission-denied') {
          reportRecipeEvent(user, { action: 'sign-in', outcome: 'turned-away' });
          setState({ status: 'turned-away', email: user.email });
          await signOut(auth);
          return;
        }
        reportRecipeEvent(user, { action: 'sign-in', outcome: 'failed', code: errorCode(thrown) });
        if (!opened) setState({ status: 'unreachable', error: 'Julia could not reach the household library. Check the connection and reload.' });
      });
      stopMembers = () => {
        current = false;
        stop();
      };
    });
    return () => {
      stopMembers();
      stopAuth();
    };
  }, []);

  async function signIn() {
    signingIn.current = true;
    setState({ status: 'checking' });
    try {
      await signInWithPopup(household().auth, new GoogleAuthProvider());
    } catch {
      signingIn.current = false;
      setState({ status: 'signed-out', error: 'Sign-in did not finish. Try again.' });
    }
  }

  async function signInAsTestUser(email: string, password: string) {
    signingIn.current = true;
    setState({ status: 'checking' });
    try {
      await signInWithEmailAndPassword(household().auth, email, password);
    } catch {
      signingIn.current = false;
      setState({ status: 'signed-out', error: 'Sign-in did not finish. Try again.' });
    }
  }

  if (state.status === 'member') {
    return (
      <Household.Provider value={{ db: state.db, user: state.user }}>
        {state.moveError ? <p className={`vintage-column ${styles.error}`} role="alert">{state.moveError}</p> : null}
        {children}
        <p className={`vintage-column ${styles.notice}`}>
          ❧ Signed in as {state.user.email}.{' '}
          <button type="button" className={styles.typewriter} onClick={() => signOut(household().auth)}>Sign out</button>
        </p>
      </Household.Provider>
    );
  }

  if (!FIREBASE_WEB_CONFIG) {
    return (
      <main className={`vintage-column ${styles.page}`}>
        <div className={styles.stack}>
          <h1 className={styles.title}>The Household Library</h1>
          <div className={styles.emptyBox}>
            <p className={styles.emptyHeading}>The household library is not set up yet.</p>
            <p className={styles.emptyLine}>The project that holds the recipes has not been created, so there is nothing to sign in to.</p>
          </div>
        </div>
      </main>
    );
  }

  if (state.status === 'waiting' || state.status === 'unreachable') {
    return (
      <main className={`vintage-column ${styles.page}`}>
        <div className={styles.stack}>
          <h1 className={styles.title}>The Household Library</h1>
          <p className={styles.error} role="alert">
            {state.status === 'waiting'
              ? 'No signal. Julia opens on this phone once it has been online here.'
              : state.error}
          </p>
          <div><button type="button" className={styles.typewriter} onClick={() => signOut(household().auth)}>Sign out</button></div>
        </div>
      </main>
    );
  }

  if (state.status === 'loading' || state.status === 'checking') {
    return (
      <main className={`vintage-column ${styles.page}`}>
        <p className={styles.loading}>Opening the household library...</p>
      </main>
    );
  }

  return (
    <main className={`vintage-column ${styles.page}`}>
      <div className={styles.stack}>
        <h1 className={styles.title}>The Household Library</h1>
        <div className={styles.emptyBox}>
          {state.status === 'turned-away'
            ? (
              <>
                <p className={styles.emptyHeading} role="alert">{state.email} is not part of this household.</p>
                <p className={styles.emptyLine}>The recipe library is private. Sign in with a household Google account.</p>
              </>
            )
            : <p className={styles.emptyHeading}>The recipe library is private to the household.</p>}
        </div>
        {state.status === 'signed-out' && state.error ? <p className={styles.error} role="alert">{state.error}</p> : null}
        {ON_PROOF_PROJECT
          ? <ProofSignIn onSignIn={signInAsTestUser} />
          : (
            <div>
              <button type="button" className={styles.solid} onClick={signIn}>
                {state.status === 'turned-away' ? 'Use another Google account' : 'Sign in with Google'}
              </button>
            </div>
          )}
      </div>
    </main>
  );
}
