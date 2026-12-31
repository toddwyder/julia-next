'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, onSnapshot, waitForPendingWrites, type Firestore } from 'firebase/firestore';

import { forgetDevice, household, onMemoryFallback } from '../../lib/firebase';
import { FIREBASE_WEB_CONFIG, ON_PROOF_PROJECT } from '../../lib/firebase-project';
import { forgetLibraries } from '../../lib/live-library';
import { LIBRARY_KEY, moveBrowserRecipes } from '../../lib/recipes';
import { errorCode, reportRecipeEvent, sendHeldReports } from '../../lib/report-recipe-event';
import { checkUnsent } from '../../lib/shopping/household';
import type { ShoppingFailure } from '../../lib/shopping/source';
import { discardUnsent } from '../../lib/shopping/unsent';
import { libraryFor } from '../../lib/test-household';
import ProofSignIn from './proof-sign-in';
import styles from './recipes.module.css';
import dialogStyles from '../shopping/shopping.module.css';

// Whose membership the server last confirmed to this device. Only that person is let in from the
// copy the device keeps, before the server answers.
const MEMBER_KEY = 'julia.household-member.v1';
// Carries the refusal over the reload that follows forgetting a removed member's copy.
const TURNED_AWAY_KEY = 'julia.turned-away.v1';
// How long a write may take to reach the server before signing out is worth a warning.
const SENDING = 1500;

const shoppingFailed = (user: User) => (action: ShoppingFailure, thrown: unknown) => {
  reportRecipeEvent(user, { action, outcome: 'failed', code: errorCode(thrown) });
};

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
  const leaving = useRef(false);
  const inside = useRef(false);
  // The database has been closed, and only a reload brings it back.
  const forgotten = useRef(false);
  const asking = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [allSent, setAllSent] = useState(false);

  /** Signs out and removes this device's copy. `removed` when they are no longer in the household. */
  async function leave(removed?: { email: string | null }) {
    leaving.current = true;
    // On screen before anything that can fail: the open page, and any draft on it, goes with it.
    setState(removed ? { status: 'turned-away', email: removed.email } : { status: 'checking' });
    let noticeKept = true;
    try {
      if (removed) window.sessionStorage.setItem(TURNED_AWAY_KEY, removed.email ?? '');
    } catch {
      // unreported: only decides whether to reload at once
      noticeKept = false;
    }
    try {
      window.localStorage.removeItem(MEMBER_KEY);
    } catch {
      // unreported: the copy it would let in is removed below
    }
    const { auth } = household();
    const user = auth.currentUser;
    // Changes a removed member had not sent are lost, which nobody chose.
    const lost = discardUnsent(window.localStorage);
    if (removed && lost && user) reportRecipeEvent(user, { action: 'shopping-sync', outcome: 'failed', code: 'discarded', count: lost });
    const failed = (thrown: unknown) => {
      if (user) reportRecipeEvent(user, { action: 'sign-out', outcome: 'failed', code: errorCode(thrown) });
    };
    // Before the sign-out, which would have the recipe listener refused.
    forgetLibraries(null);
    await signOut(auth).catch(failed);
    // unreported: the failure is told on the next line
    const left = await forgetDevice().catch(thrown => thrown);
    if (left) failed(left);
    forgotten.current = true;
    // Without the stored notice a reload would lose the refusal, so it waits for the next press.
    if (noticeKept) window.location.reload();
  }

  async function askToLeave() {
    const asked = ++asking.current;
    const sent = waitForPendingWrites(household().db).then(() => true, () => false);
    const late = new Promise<false>(resolve => setTimeout(() => resolve(false), SENDING));
    if (await Promise.race([sent, late])) return leave();
    setAllSent(false);
    dialog.current?.showModal();
    if (await sent && asked === asking.current) setAllSent(true);
  }

  useEffect(() => {
    if (!FIREBASE_WEB_CONFIG) return;
    const { auth, db } = household();
    const refused = window.sessionStorage.getItem(TURNED_AWAY_KEY);
    if (refused !== null) {
      window.sessionStorage.removeItem(TURNED_AWAY_KEY);
      setState({ status: 'turned-away', email: refused });
    }
    let stopMembers = () => {};
    const stopAuth = onAuthStateChanged(auth, user => {
      stopMembers();
      // Signed out here or in another tab, or another account: nothing of the last one stays.
      forgetLibraries(user?.uid ?? null);
      if (leaving.current) return;
      if (!user) {
        // Signed out in another tab: start again, letting go of the copy this tab holds open.
        if (inside.current) return window.location.reload();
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
      const library = libraryFor(user.email);
      const open = () => {
        opened = true;
        inside.current = true;
        sendHeldReports(user);
        checkUnsent(db, window.localStorage, user.uid, shoppingFailed(user), library.shopping);
        setState({ status: 'member', db, user, moveError });
      };
      const stop = onSnapshot(doc(db, library.members, 'members'), { includeMetadataChanges: true }, async snapshot => {
        const listed = snapshot.data()?.emails?.includes(user.email);
        const { fromCache } = snapshot.metadata;
        if (fromCache) {
          if (opened) return;
          // Recipes still in this browser join the library before it is read, unless there is no signal.
          const trusted = listed && window.localStorage.getItem(MEMBER_KEY) === user.uid;
          if (trusted && !(navigator.onLine && window.localStorage.getItem(LIBRARY_KEY) !== null)) open();
          else if (!snapshot.exists() || !navigator.onLine) setState({ status: 'waiting' });
          return;
        }
        if (confirmed || !listed) return;
        confirmed = true;
        window.localStorage.setItem(MEMBER_KEY, user.uid);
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
          // Removed since this device last let them in: their copy goes too.
          if (window.localStorage.getItem(MEMBER_KEY) === user.uid) {
            await leave({ email: user.email });
            return;
          }
          setState({ status: 'turned-away', email: user.email });
          await signOut(auth).catch(failure => reportRecipeEvent(user, { action: 'sign-out', outcome: 'failed', code: errorCode(failure) }));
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

  useEffect(() => {
    if (state.status !== 'member') return;
    const { db, user } = state;
    const again = () => {
      sendHeldReports(user);
      checkUnsent(db, window.localStorage, user.uid, shoppingFailed(user), libraryFor(user.email).shopping);
    };
    window.addEventListener('online', again);
    const unheard = onMemoryFallback(() => shoppingFailed(user)('shopping-offline', { code: 'memory-cache' }));
    return () => {
      window.removeEventListener('online', again);
      unheard();
    };
  }, [state]);

  async function signIn() {
    if (forgotten.current) return window.location.reload();
    signingIn.current = true;
    setState({ status: 'checking' });
    try {
      await signInWithPopup(household().auth, new GoogleAuthProvider());
    } catch {
      // unreported: nobody is signed in yet, and only a signed-in browser can report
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
      // unreported: nobody is signed in yet, and only a signed-in browser can report
      signingIn.current = false;
      setState({ status: 'signed-out', error: 'Sign-in did not finish. Try again.' });
    }
  }

  const warning = (
    <dialog ref={dialog} className={dialogStyles.dialog} aria-labelledby="leave-title">
      <h2 id="leave-title">{allSent ? 'Everything has been sent' : 'Changes not sent yet'}</h2>
      <p role="status">
        {allSent
          ? 'It is safe to sign out now.'
          : 'Some changes on this phone have not reached the household. Signing out now loses them. Stay signed in and they send when there is a signal.'}
      </p>
      <div className={dialogStyles.choices}>
        <button type="button" onClick={() => dialog.current?.close()} autoFocus>Stay signed in</button>
        <button type="button" className={dialogStyles.confirm} onClick={() => leave()}>{allSent ? 'Sign out' : 'Sign out and lose them'}</button>
      </div>
    </dialog>
  );

  if (state.status === 'member') {
    return (
      <Household.Provider value={{ db: state.db, user: state.user }}>
        {state.moveError ? <p className={`vintage-column ${styles.error}`} role="alert">{state.moveError}</p> : null}
        {children}
        <p className={`vintage-column ${styles.notice}`}>
          ❧ Signed in as {state.user.email}.{' '}
          <button type="button" className={styles.typewriter} onClick={askToLeave}>Sign out</button>
        </p>
        {warning}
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
          <div><button type="button" className={styles.typewriter} onClick={askToLeave}>Sign out</button></div>
          {warning}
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
