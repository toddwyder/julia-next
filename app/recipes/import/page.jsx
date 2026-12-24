'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { importProblem } from '../../../lib/import-review';
import { readImportInput, readRecipeText } from '../../../lib/recipe-import';
import { newRecipeId } from '../../../lib/recipe-record';
import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';
import AlreadyKept, { findSameSource } from './already-kept';
import Review from './review';

export default function ImportPage() {
  const library = useRecipeSource();
  const router = useRouter();
  const [input, setInput] = useState('');
  const [failedLink, setFailedLink] = useState('');
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState(null);
  const [already, setAlready] = useState(null);
  const [review, setReview] = useState(null);
  const box = useRef(null);
  const read = useRef(null);
  const onScreen = useRef(false);
  const kept = useRef(false);

  function startOver() {
    setInput('');
    setFailedLink('');
    setProblem(null);
    setAlready(null);
    setReview(null);
  }

  // Next keeps a page's state while another page is on screen. A half-done
  // import should still be here on return; a kept one must not be, and an
  // answer still on its way belongs to a visit that is over.
  useLayoutEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
      read.current?.abort();
      setReading(false);
      if (kept.current) startOver();
      kept.current = false;
    };
  }, []);

  useEffect(() => {
    if (problem) box.current?.focus();
  }, [problem]);

  // The id is made here, once per review, so every press of Keep on this review
  // stores the same one recipe.
  function openReview(draft) {
    setReview({ id: newRecipeId(), draft });
  }

  function fail(status, link) {
    const found = importProblem(status);
    if (found.paste) {
      setFailedLink(link);
      setInput('');
    }
    setProblem(found);
  }

  async function readLink(link) {
    if (!navigator.onLine) return fail('offline', link);
    read.current?.abort();
    const { signal } = read.current = new AbortController();
    setReading(true);
    let status = 'failed';
    let draft;
    let same;
    try {
      // The library may be out of reach; Keep looks again before it stores anything.
      const recipes = await library.loadLibrary().catch(() => []);
      same = findSameSource(recipes, link);
      if (!same && !signal.aborted) {
        const response = await fetch('/api/recipe-import', {
          method: 'POST', signal, body: JSON.stringify({ url: link }),
          headers: { ...await library.importHeaders(), 'Content-Type': 'application/json' },
        });
        ({ status, draft } = await response.json());
        if (draft) same = findSameSource(recipes, draft.source);
      }
    } catch {
      status = navigator.onLine ? 'failed' : 'offline';
    }
    if (signal.aborted) return;
    setReading(false);
    if (same) setAlready(same);
    else if (draft) openReview(draft);
    else fail(status, link);
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (reading) return;
    setProblem(null);
    setAlready(null);
    const pasted = readImportInput(input);
    if (pasted.kind === 'empty') fail('empty', '');
    else if (pasted.kind === 'link') {
      // A new link replaces the one set aside, so later text cannot be filed under the wrong site.
      setFailedLink('');
      readLink(pasted.url);
    } else {
      const draft = readRecipeText(pasted.text);
      openReview({ ...draft, source: failedLink || draft.source });
    }
  }

  function retryLink() {
    setProblem(null);
    setAlready(null);
    readLink(failedLink);
  }

  function stopReading() {
    read.current?.abort();
    setReading(false);
    box.current?.focus();
  }

  function handleKept(id) {
    if (!onScreen.current) return startOver();
    kept.current = true;
    router.replace(`/recipes/${id}`);
  }

  function handleDiscard() {
    startOver();
    requestAnimationFrame(() => box.current?.focus());
  }

  if (review) return <Review key={review.id} id={review.id} draft={review.draft} onKept={handleKept} onDiscard={handleDiscard} />;

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <form onSubmit={handleSubmit} noValidate className={styles.importForm}>
        <h1 className={styles.displayHeading}>Import a recipe</h1>
        {failedLink ? <p className={styles.importLink}>
          <span>Link kept for this recipe: <a href={failedLink} target="_blank" rel="noopener noreferrer">{failedLink}<span className={styles.srOnly}> (opens in a new tab)</span></a></span>
          <button type="button" className={styles.quietButton} disabled={reading} onClick={() => { setFailedLink(''); setProblem(null); box.current?.focus(); }}>Forget this link</button>
        </p> : null}
        {problem ? <div className={styles.importAlert} role="alert" id="import-problem">
          <p>{problem.text}</p>
          {problem.how ? <p>{problem.how}</p> : null}
        </div> : null}
        {problem?.retry ? <div><button type="button" className={styles.quietButton} onClick={retryLink}>Try the link again</button></div> : null}
        {already ? <AlreadyKept recipe={already} /> : null}
        <div className={styles.importField}>
          <label htmlFor="import-input">Paste a link, or the recipe&rsquo;s text</label>
          <textarea id="import-input" ref={box} rows={7} value={input} readOnly={reading} aria-describedby={problem ? 'import-problem import-promise' : 'import-promise'}
            autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={event => setInput(event.target.value)} />
        </div>
        <p className={styles.importHint} id="import-promise">Nothing is saved until you press Keep.</p>
        <div className={styles.importActions}>
          <button type="submit" className={styles.solidButton} disabled={reading}>Read recipe</button>
          {reading ? <button type="button" className={styles.quietButton} onClick={stopReading}>Stop</button> : null}
        </div>
        <p role="status" className={styles.importHint}>{reading ? 'Reading the recipe. This can take a few seconds.' : ''}</p>
      </form>
    </main>
  );
}
