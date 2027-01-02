'use client';

import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';

import { keepSignInOff, leaveSignInCode, readReturn, SIGN_IN_FILE, signInFile } from '../../../lib/keep-sign-in';
import { isKeepStatus, keepWarning, uncheckedSince, type KeepStatus } from '../../../lib/shopping/keep';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project';
import { errorCode } from '../../../lib/report-recipe-event';
import { useHousehold } from '../../recipes/household-gate';
import { useRecipeSource } from '../../recipes/recipe-provider';
import styles from '../../recipes/recipes.module.css';

/** The number of the file downloaded here: only its sign-in is taken, so no link can hand one in. */
const NONCE_KEY = 'julia.keep-sign-in.v1';
/** The sync looks once a minute while it waits for a sign-in. */
const SLOW = 2 * 60_000;

export default function VoiceAddingPage() {
  // A preview has no household. The test site has one and no sync to sign in: it shows how voice adding is going.
  const household = useHousehold() as ReturnType<typeof useHousehold> | null;
  const signInOff = keepSignInOff(FIREBASE_WEB_CONFIG?.projectId);
  /** Undefined while it is still being read, null when there is none. */
  const [status, setStatus] = useState<KeepStatus | null>();
  const [now, setNow] = useState(() => Date.now());
  const [sentAt, setSentAt] = useState('');
  const [problem, setProblem] = useState('');
  const [slow, setSlow] = useState(false);
  const { report } = useRecipeSource();
  const failed = (thrown: unknown) => report({ action: 'keep-sync', outcome: 'failed', code: errorCode(thrown) });

  useEffect(() => {
    if (!household) return;
    return onSnapshot(doc(household.db, 'keepSync', 'status'), snapshot => {
      const data = snapshot.data();
      setStatus(isKeepStatus(data) ? data : null);
    }, failed);
  }, [household]);

  // The sync goes stale by time alone.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const back = household && !signInOff && readReturn(window.location.hash);
    if (!back) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (back.nonce !== window.localStorage.getItem(NONCE_KEY)) {
      failed({ name: 'wrongbrowser' });
      setProblem('This sign-in did not come from a file downloaded in this browser. Download the file again here.');
      return;
    }
    window.localStorage.removeItem(NONCE_KEY);
    const now = new Date().toISOString();
    setSentAt(now);
    leaveSignInCode(household.db, { code: back.code, email: household.user.email!, sentAt: now }, (db, path, request) => setDoc(doc(db, path), request))
      .catch(thrown => {
        failed(thrown);
        setProblem('Julia could not save the sign-in. Download the file and try again.');
      });
  }, [household]);

  useEffect(() => {
    if (!sentAt) return;
    const late = setTimeout(() => setSlow(true), SLOW);
    return () => clearTimeout(late);
  }, [sentAt]);

  function download() {
    const nonce = crypto.randomUUID();
    window.localStorage.setItem(NONCE_KEY, nonce);
    setProblem('');
    const file = signInFile(`${window.location.origin}/settings/voice`, nonce);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }));
    link.download = SIGN_IN_FILE;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  /** What the saved status says, and what to do about it. */
  function saved() {
    if (status === undefined) return '';
    const warning = keepWarning(status, now);
    if (warning === 'stale') return `Voice adding has stopped: Julia has not checked Google Keep since ${new Date(uncheckedSince(status!)).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Until it works again, add things on the shopping list yourself, and tell your builder.`;
    // Before the first good check there is nothing that could have stopped.
    if (warning === 'needs-person') return status!.lastSyncAt ? 'Voice adding has stopped: Julia needs a new sign-in. Sign in again below to mend it. Until then, add things on the shopping list yourself.' : 'Voice adding needs you to sign in to Google.';
    // Working means checked since the sign-in this page sent, if it sent one.
    if (status?.lastSyncAt && status.lastSyncAt >= sentAt) return 'Voice adding is working. Say “Hey Google, add oregano to my shopping list”.';
    if (sentAt) return 'Signed in. Julia is checking your Google Keep list...';
    return `Voice adding is not working yet.${signInOff ? '' : ' Sign in below to start it.'}`;
  }

  /** A sign-in this page sent that the sync has not answered. */
  const pending = sentAt && status?.codeAt !== sentAt;
  const message = problem
    || (pending ? (slow ? 'The server has not taken the sign-in yet. Tell your builder.' : 'Sending the sign-in to Julia...')
      : sentAt && status?.codeRefused ? 'Google did not accept that sign-in. Download the file and try again.'
        : saved());

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Voice adding</h1>
      {!household ? <p>This works only on the real site.</p> : <>
        <p role="status">{message}</p>
        <p>Sign in to Google once, on your Windows computer with Chrome, so that what you say to Google reaches the shopping list.</p>
        {signInOff ? <p>This works only on the real site.</p> : <>
          <ol>
            <li>Press the button, then open the downloaded file. If Windows warns you, choose &ldquo;More info&rdquo; and &ldquo;Run anyway&rdquo;.</li>
            <li>A new Chrome window opens. Sign in with the Google account your phone uses, and press &ldquo;I agree&rdquo;. The window closes by itself.</li>
          </ol>
          <p><button type="button" className={styles.solidButton} onClick={download}>Download the sign-in file</button></p>
        </>}
        <p className={styles.importHint}>This gives Julia&rsquo;s server a key to your whole Google account; it uses it only for the Keep shopping list.</p>
      </>}
    </main>
  );
}
