'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { fieldsToKeep, missingNote } from '../../../lib/import-review';
import { isWebAddress } from '../../../lib/recipe-record';
import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';
import AlreadyKept, { findSameSource, findSameTitle, findSameWords } from './already-kept';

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

// Enter in a one-line box would press Keep before the rest has been looked at.
function stopEnter(event) {
  if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
}

export default function Review({ id, draft, copyAllowed, onEdit, onKept, onDiscard }) {
  const library = useRecipeSource();
  const [problem, setProblem] = useState(null);
  const [already, setAlready] = useState(null);
  const [keeping, setKeeping] = useState(false);
  const busy = useRef(false);
  const agreed = useRef(null);
  const form = useRef(null);
  const heading = useRef(null);
  const note = missingNote(draft);
  const { leftOut, doubts = [] } = draft;
  const nothingFound = !draft.ingredients && !draft.steps;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  async function keep(copyIsFine) {
    if (busy.current) return;
    const checked = fieldsToKeep(new FormData(form.current));
    const wrong = checked.problem ?? (checked.ask?.field === agreed.current ? null : checked.ask);
    agreed.current = checked.ask?.field ?? null;
    setAlready(null);
    setProblem(wrong ?? null);
    if (wrong) {
      const box = form.current.elements.namedItem(wrong.field);
      box.focus({ preventScroll: true });
      box.parentElement.scrollIntoView({ block: 'start' });
      return;
    }
    busy.current = true;
    setKeeping(true);
    try {
      // A Keep whose answer was lost has already stored this id, so that one is not a copy.
      const others = copyIsFine ? [] : (await library.loadLibrary()).filter(recipe => recipe.id !== id);
      const copy = findSameSource(others, checked.fields.source) ?? findSameWords(others, checked.fields);
      const same = copy ?? findSameTitle(others, checked.fields.title);
      if (!same) {
        await library.keepRecipe(id, checked.fields);
        onKept(id);
        return;
      }
      setAlready({ recipe: same, byName: !copy });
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

  const problemAt = name => problem?.field === name ? <p className={styles.importAlert} role="alert" id="review-problem">{problem.text}</p> : null;

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <form ref={form} noValidate className={styles.importForm} onKeyDown={stopEnter}
        onSubmit={event => { event.preventDefault(); keep(copyAllowed); }} onInput={() => onEdit(Object.fromEntries(new FormData(form.current)))}>
        <h1 className={styles.displayHeading} ref={heading} tabIndex={-1}>Check the recipe</h1>
        <p className={styles.importHint}>Fix anything that looks wrong. Nothing is saved until you press Keep.</p>
        {note ? <p className={styles.importNote}>{note}</p> : null}
        {doubts.length ? <div className={styles.importNote} data-testid="doubts">
          <p>{doubts.length === 1 ? 'This line is not in the recipe below. It may be a note, or a step Julia missed. If it belongs' : 'These lines are not in the recipe below. They may be notes, or steps Julia missed. If one belongs'}, copy it into a box.</p>
          <ul>{doubts.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div> : null}
        {isWebAddress(draft.source) ? <p className={styles.importHint}>
          From <a href={draft.source} target="_blank" rel="noopener noreferrer">{new URL(draft.source).hostname.replace(/^www\./, '')}<span className={styles.srOnly}> (opens in a new tab)</span></a>
        </p> : null}
        <div className={styles.importField}>
          <label htmlFor="review-title">Title</label>
          {problemAt('title')}
          <input {...field('title')} type="text" autoComplete="off" defaultValue={draft.title} />
        </div>
        <div className={styles.importPair}>
          <div className={styles.importField}>
            <label htmlFor="review-yield">Serves or makes</label>
          {problemAt('yield')}
            <input {...field('yield')} type="text" autoComplete="off" defaultValue={draft.yield} />
          </div>
          <div className={styles.importField}>
            <label htmlFor="review-totalMinutes">Total time in minutes</label>
          {problemAt('totalMinutes')}
            <input {...field('totalMinutes')} type="text" inputMode="numeric" autoComplete="off" defaultValue={draft.totalMinutes ?? ''} />
          </div>
        </div>
        <div className={styles.importField}>
          <label htmlFor="review-ingredients">Ingredients, one on each line</label>
          {problemAt('ingredients')}
          <GrowingBox {...field('ingredients')} defaultValue={draft.ingredients} />
        </div>
        <div className={styles.importField}>
          <label htmlFor="review-steps">Preparation, one step on each line</label>
          {problemAt('steps')}
          <GrowingBox {...field('steps')} defaultValue={draft.steps} />
        </div>
        <div className={styles.importField}>
          <label htmlFor="review-source">Web link</label>
          {problemAt('source')}
          <input {...field('source')} type="text" inputMode="url" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} defaultValue={draft.source} />
        </div>
        {leftOut.length ? <details className={styles.leftOut} open={!draft.ingredients || !draft.steps || (draft.unsure && !doubts.length) || leftOut.length <= FEW_LINES}>
          <summary>Left out ({leftOut.length} {leftOut.length === 1 ? 'line' : 'lines'})</summary>
          <div className={styles.leftOutPaper}>
            <p>Nothing you pasted was thrown away. These lines were already used above, or are not part of the recipe. If one belongs in the recipe, copy it into a box.</p>
            <div data-testid="left-out">{leftOut.map((line, index) => <p key={index}>{line}</p>)}</div>
          </div>
        </details> : null}
        {problemAt(null)}
        {already ? <AlreadyKept {...already} again="Keep this one too" onAgain={() => keep(true)} /> : null}
        <div className={styles.importActions}>
          <button type="submit" className={styles.solidButton} aria-disabled={keeping} onClick={event => {
            // The second half of a double press must not answer a question the first half raised.
            if (event.detail > 1) event.preventDefault();
          }}>{keeping ? 'Keeping...' : 'Keep'}</button>
          <button type="button" className={styles.quietButton} disabled={keeping} onClick={onDiscard}>Discard</button>
        </div>
      </form>
    </main>
  );
}
