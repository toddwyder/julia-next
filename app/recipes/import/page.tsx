'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import { cameBack, loadProgress, saveProgress, type ImportDraft, type ImportReview } from '../../../lib/import-progress';
import { importProblem } from '../../../lib/import-review';
import { readImportInput, readRecipeText } from '../../../lib/recipe-import';
import { newRecipeId } from '../../../lib/recipe-record';
import { askForPage, clipEvent, clippedFrom, importBody, madeHere, type Clip, type ClippedPage } from '../../../lib/web-clipper';
import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';
import AlreadyKept, { findSameSource } from './already-kept';
import Review from './review';

type Recipe = NonNullable<ReturnType<typeof findSameSource>>;
/** A link that came from the bookmark button, with the page if it arrived. */
type Button = { page?: ClippedPage };
type Draft = ImportDraft & { source?: string };
type Open = ImportReview & { copyAllowed?: boolean };
type Problem = ReturnType<typeof importProblem>;

const OTHER_BUTTON = 'That button was not made in this browser, so Julia has not read the page. Make it again in Settings, under Browser button, or press Read recipe to read the link.';

const sameSite = (one: string, other: string) => new URL(one).hostname.replace(/^www\./, '') === new URL(other).hostname.replace(/^www\./, '');

export default function ImportPage() {
  const library = useRecipeSource();
  const router = useRouter();
  const [input, setInput] = useState('');
  const [failedLink, setFailedLink] = useState('');
  const [fetching, setFetching] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [already, setAlready] = useState<{ recipe: Recipe; link: string; button?: Button } | null>(null);
  const [review, setReview] = useState<Open | null>(null);
  // The page the bookmark button was pressed on, until that browser has handed it over.
  const [clip, setClip] = useState<Clip | null>(null);
  // Worked out, not stored, so that no way of ending either one can leave the screen reading.
  const reading = fetching || clip !== null;
  // Until the page has loaded, what is typed is lost: the box is emptied or put back,
  // and the button sends a bare form. So neither takes anything before then.
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const read = useRef<AbortController>(null);
  const onScreen = useRef(false);
  const restored = useRef(false);
  // Whether a press of the button has yet to report how it ended.
  const pressed = useRef(false);
  const savedReview = useRef<Open | null>(null);

  function startOver() {
    saveProgress(library.scope, { input: '', failedLink: '', review: null });
    setInput('');
    setFailedLink('');
    setProblem(null);
    setAlready(null);
    setReview(null);
    setClip(null);
  }

  function reportPress(ended: string, received = false) {
    pressed.current = false;
    library.report(clipEvent(ended, received));
  }

  // Next keeps a page's state while another page is on screen. Leaving ends this
  // import, so that opening Import again starts with an empty box. Development
  // takes a new screen down and puts it straight back, so wait a tick to be sure.
  useLayoutEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
      read.current?.abort();
      setFetching(false);
      queueMicrotask(() => {
        if (onScreen.current) return;
        if (pressed.current) reportPress('left');
        startOver();
      });
    };
  }, []);

  useEffect(() => {
    if (problem) box.current?.focus();
  }, [problem]);

  // The first run only looks for an import that a reload cut short, and forgets
  // any other.
  useEffect(() => {
    if (restored.current) {
      // An open review saves its own corrections, which this copy does not have.
      if (!review || review !== savedReview.current) saveProgress(library.scope, { input, failedLink, review });
      savedReview.current = review;
      return;
    }
    restored.current = true;
    setReady(true);
    const sent = clippedFrom(window.location.hash);
    if (!sent && window.location.hash.startsWith('#clip=')) {
      window.history.replaceState(null, '', window.location.pathname);
      library.report(clipEvent('bad-link'));
    }
    if (sent) {
      // Taken off the address, so that a reload does not ask for the page again.
      window.history.replaceState(null, '', window.location.pathname);
      startOver();
      setInput(sent.link);
      // The link stays in the box, for the person to read or not.
      if (!madeHere(sent.key)) {
        library.report(clipEvent('other-button'));
        return setProblem({ paste: false, how: '', text: OTHER_BUTTON });
      }
      pressed.current = true;
      return setClip(sent);
    }
    const progress = cameBack() ? loadProgress(library.scope) : null;
    if (!progress) return startOver();
    setInput(progress.input);
    setFailedLink(progress.failedLink);
    setReview(progress.review);
  }, [library.scope, input, failedLink, review]);

  useEffect(() => {
    if (!clip) return;
    return askForPage(clip, page => {
      setClip(null);
      readLink(clip.link, false, { page });
    });
  }, [clip]);

  // The id is made here, once per review, so every press of Keep on this review
  // stores the same one recipe.
  function openReview(draft: Draft, copyAllowed = false) {
    setReview({ id: newRecipeId(), draft, copyAllowed });
  }

  function fail(status: string, link: string) {
    const found = importProblem(status);
    if (found.paste) {
      // A site's front page is nobody's recipe, so it is not worth keeping.
      if (new URL(link).pathname !== '/') setFailedLink(link);
      setInput('');
    }
    setProblem(found);
  }

  async function readLink(link: string, copyAllowed = false, button?: Button) {
    if (!navigator.onLine) {
      if (button) reportPress('offline', Boolean(button.page));
      else library.report({ action: 'import', outcome: 'turned-away', code: 'offline' });
      return fail('offline', link);
    }
    read.current?.abort();
    const { signal } = read.current = new AbortController();
    setFetching(true);
    if (button) pressed.current = true;
    let status = 'failed';
    let unanswered = false;
    let draft: Draft | undefined;
    let same: Recipe | undefined;
    try {
      // The library may be out of reach; Keep looks again before it stores anything.
      const recipes = await library.loadLibrary().catch(() => []);
      if (!copyAllowed) same = findSameSource(recipes, link);
      if (!same && !signal.aborted) {
        const response = await fetch('/api/recipe-import', {
          method: 'POST', signal, body: importBody(link, button?.page),
          headers: { ...await library.importHeaders(), 'Content-Type': 'application/json' },
        });
        ({ status, draft } = await response.json());
        if (draft && !copyAllowed) same = findSameSource(recipes, draft.source);
      }
    } catch {
      status = navigator.onLine ? 'failed' : 'offline';
      unanswered = true;
    }
    if (signal.aborted) return;
    setFetching(false);
    if (button) reportPress(same ? 'already-kept' : draft ? 'review' : status, Boolean(button.page));
    // The server logs what it answers. A pasted link it never answered is only known here.
    else if (unanswered) library.report(status === 'offline' ? { action: 'import', outcome: 'turned-away', code: status } : { action: 'import', outcome: 'failed', code: 'request-failed' });
    if (same) setAlready({ recipe: same, link, button });
    else if (draft) openReview(draft, copyAllowed);
    else fail(status, link);
  }

  function handleSubmit(event: FormEvent) {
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
      // A page that names its own address on another site is not the page that failed.
      openReview({ ...draft, source: failedLink && (!draft.source || sameSite(draft.source, failedLink)) ? failedLink : draft.source });
    }
  }

  function stopReading() {
    read.current?.abort();
    if (pressed.current) reportPress('stopped');
    setClip(null);
    setFetching(false);
    box.current?.focus();
  }

  function handleKept(id: string) {
    // Leaving has already forgotten this import.
    if (!onScreen.current) return;
    saveProgress(library.scope, { input: '', failedLink: '', review: null });
    router.replace(`/recipes/${id}`);
  }

  function handleDiscard() {
    startOver();
    requestAnimationFrame(() => box.current?.focus());
  }

  if (review) return <Review key={review.id} {...review} draft={review.draft as ComponentProps<typeof Review>['draft']} copyAllowed={review.copyAllowed ?? false} onKept={handleKept} onDiscard={handleDiscard}
    onEdit={(fields: Record<string, unknown>) => saveProgress(library.scope, { input, failedLink, review: { ...review, draft: { ...review.draft, ...fields } } })} />;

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
        {already ? <AlreadyKept recipe={already.recipe} again="Read the link again anyway" onAgain={() => { setAlready(null); readLink(already.link, true, already.button); }} /> : null}
        <div className={styles.importField}>
          <label htmlFor="import-input">Paste a link, or the recipe&rsquo;s text</label>
          <textarea id="import-input" ref={box} rows={7} value={input} readOnly={reading || !ready} aria-describedby={problem ? 'import-problem import-promise' : 'import-promise'}
            autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={event => setInput(event.target.value)} />
        </div>
        <p className={styles.importHint} id="import-promise">Nothing is saved until you press Keep.</p>
        <div className={styles.importActions}>
          <button type="submit" className={styles.solidButton} disabled={reading || !ready}>Read recipe</button>
          {reading ? <button type="button" className={styles.quietButton} onClick={stopReading}>Stop</button> : null}
        </div>
        <p role="status" className={styles.importHint}>{reading ? 'Reading the recipe. This can take a few seconds.' : ''}</p>
      </form>
    </main>
  );
}
