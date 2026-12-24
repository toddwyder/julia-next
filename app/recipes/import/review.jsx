'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { fieldsToKeep, missingNote } from '../../../lib/import-review';
import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';
import AlreadyKept, { findSameSource } from './already-kept';

const FEW_LINES = 8;

// A box as tall as its text, so a long recipe is read down the page and never
// scrolled inside a small window.
function GrowingBox(props) {
  const box = useRef(null);
  const fit = () => {
    const element = box.current;
    if (!element) return;
    // Measuring shortens the page for a moment, which can move it under the reader.
    const top = window.scrollY;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
    if (window.scrollY !== top) window.scrollTo(0, top);
  };
  useLayoutEffect(() => {
    fit();
    document.fonts?.ready.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return <textarea ref={box} rows={3} onInput={fit} {...props} />;
}

export default function Review({ id, draft, onKept, onDiscard }) {
  const library = useRecipeSource();
  const [problem, setProblem] = useState(null);
  const [already, setAlready] = useState(null);
  const [keeping, setKeeping] = useState(false);
  const busy = useRef(false);
  const heading = useRef(null);
  const note = missingNote(draft);
  const { leftOut } = draft;
  const nothingFound = !draft.ingredients && !draft.steps;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  async function handleKeep(event) {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const checked = fieldsToKeep(new FormData(form), draft.source);
    setAlready(null);
    setProblem(checked.problem ?? null);
    if (checked.problem) {
      form.elements.namedItem(checked.problem.field).focus();
      return;
    }
    busy.current = true;
    setKeeping(true);
    try {
      // A Keep whose answer was lost has already stored this id, so that one is not a copy.
      const same = draft.source ? findSameSource((await library.loadLibrary()).filter(recipe => recipe.id !== id), draft.source) : undefined;
      if (!same) {
        await library.keepRecipe(id, checked.fields);
        onKept(id);
        return;
      }
      setAlready(same);
    } catch {
      setProblem({ field: null, text: 'Julia could not keep this recipe. Everything is still on this page, so press Keep to try again.' });
    }
    busy.current = false;
    setKeeping(false);
  }

  const field = name => ({
    id: `review-${name}`, name,
    'aria-invalid': problem?.field === name || undefined,
    'aria-describedby': problem?.field === name ? 'review-problem' : undefined,
  });

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <form onSubmit={handleKeep} noValidate className={styles.importForm}>
        <h1 className={styles.displayHeading} ref={heading} tabIndex={-1}>Check the recipe</h1>
        <p className={styles.importHint}>Fix anything that looks wrong. Nothing is saved until you press Keep.</p>
        {note ? <p className={styles.importNote}>{note}</p> : null}
        {draft.source ? <p className={styles.importHint}>
          From <a href={draft.source} target="_blank" rel="noopener noreferrer">{new URL(draft.source).hostname.replace(/^www\./, '')}<span className={styles.srOnly}> (opens in a new tab)</span></a>
        </p> : null}
        <div className={styles.importField}>
          <label htmlFor="review-title">Title</label>
          <input {...field('title')} type="text" autoComplete="off" defaultValue={draft.title} />
        </div>
        <div className={styles.importPair}>
          <div className={styles.importField}>
            <label htmlFor="review-yield">Serves or makes</label>
            <input {...field('yield')} type="text" autoComplete="off" defaultValue={draft.yield} />
          </div>
          <div className={styles.importField}>
            <label htmlFor="review-totalMinutes">Total time in minutes</label>
            <input {...field('totalMinutes')} type="text" inputMode="numeric" autoComplete="off" defaultValue={draft.totalMinutes ?? ''} />
          </div>
        </div>
        <div className={styles.importField}>
          <label htmlFor="review-ingredients">Ingredients, one on each line</label>
          <GrowingBox {...field('ingredients')} defaultValue={draft.ingredients} />
        </div>
        <div className={styles.importField}>
          <label htmlFor="review-steps">Preparation, one step on each line</label>
          <GrowingBox {...field('steps')} defaultValue={draft.steps} />
        </div>
        {leftOut.length ? <details className={styles.leftOut} open={nothingFound || leftOut.length <= FEW_LINES}>
          <summary>Left out ({leftOut.length} {leftOut.length === 1 ? 'line' : 'lines'})</summary>
          <div className={styles.leftOutPaper}>
            <p>These lines are not in the recipe above. If one belongs there, copy it into a box.</p>
            <div data-testid="left-out">{leftOut.map((line, index) => <p key={index}>{line}</p>)}</div>
          </div>
        </details> : null}
        {problem ? <p className={styles.importAlert} role="alert" id="review-problem">{problem.text}</p> : null}
        {already ? <AlreadyKept recipe={already} /> : null}
        <div className={styles.importActions}>
          <button type="submit" className={styles.solidButton} aria-disabled={keeping}>{keeping ? 'Keeping...' : 'Keep'}</button>
          <button type="button" className={styles.quietButton} disabled={keeping} onClick={onDiscard}>Discard</button>
        </div>
      </form>
    </main>
  );
}
