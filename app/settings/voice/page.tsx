'use client';

import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';

import { keepSignInOff, leaveSignInCode, readReturn, SIGN_IN_FILE, signInFile } from '../../../lib/keep-sign-in';
import { isKeepStatus, type KeepStatus } from '../../../lib/shopping/keep';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project';
import { errorCode } from '../../../lib/report-recipe-event';
import { useHousehold } from '../../recipes/household-gate';
import { useRecipeSource } from '../../recipes/recipe-provider';
import styles from '../../recipes/recipes.module.css';

/** The number of the file downloaded here: only its sign-in is taken, so no link can hand one in. */
const NONCE_KEY = 'julia.keep-sign-in.v1';
/** The sync looks every few seconds while it waits for a sign-in. */
const SLOW = 2 * 60_000;
/** Said to the household, and where there is none: anybody may read what the sign-in gives away. */
const WHAT_THE_SIGN_IN_GIVES = 'This gives Julia’s server a key to your whole Google account. To find your shopping list, the server has to download all your Keep notes each time it looks. It uses only the shopping list, and doesn’t save, show or change your other notes.';

export default function VoiceAddingPage() {
  // A preview has no household, and no sync to sign in. Nor does the test site.
  const signedIn = useHousehold() as ReturnType<typeof useHousehold> | null;
  const household = keepSignInOff(FIREBASE_WEB_CONFIG?.projectId) ? null : signedIn;
  const [status, setStatus] = useState<KeepStatus | null>(null);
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

  useEffect(() => {
    const back = household && readReturn(window.location.hash);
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

  const answered = sentAt && status?.codeAt === sentAt;
  const working = status && !status.needsPerson && status.lastSyncAt && (!sentAt || answered && status.lastSyncAt >= sentAt);
  const message = problem
    || (answered && status.codeRefused ? 'Google did not accept that sign-in. Download the file and try again.'
      : working ? 'Voice adding is working. Say “Hey Google, add oregano to my shopping list”.'
        : answered ? 'Signed in. Julia is checking your Google Keep list...'
          : sentAt ? (slow ? 'The server has not taken the sign-in yet. Tell your builder.' : 'Sending the sign-in to Julia...')
            : status?.needsPerson ? 'Voice adding needs you to sign in to Google.' : '');

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Voice adding</h1>
      {!household ? <>
        <p>This works only on the real site.</p>
        <p className={styles.importHint}>{WHAT_THE_SIGN_IN_GIVES}</p>
      </> : <>
        <p role="status">{message}</p>
        <p>Sign in to Google once, on your Windows computer with Chrome, so that what you say to Google reaches the shopping list.</p>
        <ol>
          <li>Press the button, then open the downloaded file. If Windows warns you, choose &ldquo;More info&rdquo; and &ldquo;Run anyway&rdquo;.</li>
          <li>A new Chrome window opens. Sign in with the Google account your phone uses, and press &ldquo;I agree&rdquo;.</li>
        </ol>
        <p><button type="button" className={styles.solidButton} onClick={download}>Download the sign-in file</button></p>
        <p className={styles.importHint}>The window closes by itself. {WHAT_THE_SIGN_IN_GIVES}</p>
      </>}
    </main>
  );
}
