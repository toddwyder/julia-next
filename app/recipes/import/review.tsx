'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import { copyNote } from '../../../lib/copy-note';
import { editedReading, fieldsToKeep, missingNote, readingAnswer, readingText } from '../../../lib/import-review';
import type { IngredientEdit } from '../../../lib/recipe-edit';
import type { Reading } from '../../../lib/recipe-reading/shape';
import { readingFlags } from '../../../lib/recipe-reading/whole-amounts';
import { isWebAddress } from '../../../lib/recipe-record';
import GrowingBox from '../growing-box';
import type { LibraryRecipe } from '../library-read';
import { errorCode } from '../../../lib/report-recipe-event';
import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';
import AlreadyKept, { findSameSource, findSameTitle, findSameWords } from './already-kept';
import ReadingPanel from './reading-panel';

const FEW_LINES = 8;
// Longer than the server is allowed to take, so its own answer comes first.
const READING_WAIT_MS = 65_000;
const SAFE = 'Your recipe is safe: Keep saves it as written.';

type Words = { ingredients: string; steps: string };
type Read = { reading: Reading; standIn: boolean; text: Words };
type Problem = { field: string | null; text: string; withReading?: boolean };
type Draft = {
  copy?: unknown;
  title?: string; yield?: string; totalMinutes?: number | null; ingredients: string; steps: string; source?: string;
  leftOut: string[]; doubts?: string[]; unsure?: boolean;
};
type Props = {
  id: string; draft: Draft; copyAllowed: boolean;
  onEdit: (typed: Record<string, FormDataEntryValue>) => void; onKept: (id: string) => void; onDiscard: () => void;
};

const sameText = (one: Words, other: Words) => one.ingredients === other.ingredients && one.steps === other.steps;

// Enter in a one-line box would press Keep before the rest has been looked at.
function stopEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') event.preventDefault();
}

export default function Review({ id, draft, copyAllowed, onEdit, onKept, onDiscard }: Props) {
  const library = useRecipeSource();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [already, setAlready] = useState<{ recipe: LibraryRecipe; byName: boolean } | null>(null);
  const [keeping, setKeeping] = useState(false);
  // The last reading the AI gave, { reading, standIn, text }, and why the last
  // asking gave none. A reading with changes to it stays until another arrives.
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // What the owner changed in the reading, by ingredient id.
  const [edits, setEdits] = useState<Record<string, IngredientEdit>>({});
  // True once Read again has been pressed and the changes it would lose named.
  const [replacing, setReplacing] = useState(false);
  const [asking, setAsking] = useState(false);
  // The two boxes as they are now, once anything has been typed or sent.
  const [boxes, setBoxes] = useState<Words | null>(null);
  const request = useRef<AbortController>(null);
  const reread = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const agreed = useRef<string>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const note = missingNote(draft);
  const { leftOut, doubts = [] } = draft;
  const changed = Object.keys(edits).length > 0;
  const edited = read ? editedReading(read.reading, edits, read.text.ingredients) : null;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  // Leaving the screen ends a reading still on its way.
  useLayoutEffect(() => () => {
    request.current?.abort();
    setAsking(false);
  }, []);

  // The AI reads the recipe as soon as it is on screen. Waiting a tick lets a
  // screen that is taken down at once ask for nothing. An answer already here is
  // kept; a reading cut off by leaving the page is asked for again on return.
  useEffect(() => {
    if (read || failure) return;
    const timer = setTimeout(askAI);
    return () => clearTimeout(timer);
  }, []);

  async function askAI() {
    const text = readingText(new FormData(form.current!));
    setBoxes(text);
    setFailure(null);
    setReplacing(false);
    if (!changed) setRead(null);
    setProblem(null);
    if (!text.ingredients) return setFailure('Add the ingredients first, one on each line.');
    request.current?.abort();
    const controller = request.current = new AbortController();
    const timer = setTimeout(() => controller.abort('timeout'), READING_WAIT_MS);
    setAsking(true);
    let answer;
    try {
      const response = await fetch('/api/recipe-reading', {
        method: 'POST', signal: controller.signal, body: JSON.stringify(text),
        headers: { ...await library.importHeaders(), 'Content-Type': 'application/json' },
      });
      // unreported: a body that is not JSON is reported just below
      const body = await response.json().catch(() => null);
      // The server records its own answers. One that is not its own, from the platform, only this screen sees.
      if (body === null && response.status >= 500 && !controller.signal.aborted) library.report({ action: 'reading', outcome: 'failed', code: 'http-error' });
      answer = readingAnswer(response.status, body, text);
    } catch {
      // The server cannot record a request that never reached it. Stop and leaving are not failures.
      const stopped = controller.signal.aborted && controller.signal.reason !== 'timeout';
      const code = controller.signal.reason === 'timeout' ? 'timeout' : navigator.onLine ? 'request-failed' : 'offline';
      if (!stopped) library.report({ action: 'reading', outcome: code === 'offline' ? 'turned-away' : 'failed', code });
      answer = {
        problem: controller.signal.reason === 'timeout' ? 'Julia waited too long for the AI and stopped. (No HTTP status: the server did not answer.)'
          : 'Julia could not reach its server to have this read. Check the connection and try again. (No HTTP status: the server did not answer.)',
      };
    }
    clearTimeout(timer);
    if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
    setAsking(false);
    // A Keep pressed while waiting left a message that is no longer true.
    setProblem(null);
    if (!answer.reading) return setFailure(answer.problem);
    setEdits({});
    setRead({ ...answer, text });
  }

  // A second reading takes the place of the first, changes and all.
  function readAgain() {
    if (changed && !replacing) return setReplacing(true);
    askAI();
  }

  function editIngredient(ingredientId: string, changes: IngredientEdit) {
    setProblem(null);
    setReplacing(false);
    setEdits(all => ({ ...all, [ingredientId]: { ...all[ingredientId], ...changes } }));
  }

  function stopAsking() {
    request.current?.abort();
    setAsking(false);
    setProblem(null);
    setFailure('You stopped the reading.');
    requestAnimationFrame(() => reread.current?.focus());
  }

  async function keep(copyIsFine: boolean, wordsOnly = false) {
    if (busy.current) return;
    if (asking) return setProblem({ field: null, text: 'Julia is still reading. Press Keep when it has finished, or press Stop.' });
    const checked = fieldsToKeep(new FormData(form.current!));
    const wrong = checked.problem ?? (checked.ask?.field === agreed.current ? null : checked.ask);
    agreed.current = checked.ask?.field ?? null;
    setAlready(null);
    setProblem(wrong ?? null);
    if (wrong) {
      const box = form.current!.elements.namedItem(wrong.field!) as HTMLInputElement;
      box.focus({ preventScroll: true });
      box.parentElement!.scrollIntoView({ block: 'start' });
      return;
    }
    busy.current = true;
    setKeeping(true);
    // With no connection the store may not answer for a long time, or at all, so say it now.
    if (!navigator.onLine) library.report({ action: 'import', outcome: 'turned-away', code: 'offline' });
    const fields = checked.fields!;
    let reading: Reading | undefined;
    let written = '';
    try {
      // A Keep whose answer was lost has already stored this id, so that one is not a copy.
      const others = copyIsFine ? [] : (await library.loadLibrary().catch(thrown => {
        // keepRecipe reports its own failures. This look for a copy comes before it.
        library.report({ action: 'import', outcome: 'failed', code: errorCode(thrown) });
        throw thrown;
      })).filter(recipe => recipe.id !== id);
      const copy = findSameSource(others, fields.source) ?? findSameWords(others, fields);
      const same = copy ?? findSameTitle(others, fields.title);
      if (!same) {
        // A reading goes with the recipe only while it is of the very words being kept.
        if (!wordsOnly && read && sameText(read.text, fields)) {
          const [bad] = edited!.badAmounts;
          if (bad) {
            busy.current = false;
            setKeeping(false);
            setProblem({ field: null, text: 'One amount is not a number. Fix it, or empty it, before you keep the recipe.' });
            const box = document.getElementById(`reading-amount-${bad}`)!;
            box.focus({ preventScroll: true });
            box.scrollIntoView({ block: 'center' });
            return;
          }
          const [noName] = edited!.unnamed;
          if (noName) {
            busy.current = false;
            setKeeping(false);
            setProblem({ field: null, text: 'Every ingredient needs a name. Fill it in before you keep the recipe.' });
            const box = document.getElementById(`reading-name-${noName}`)!;
            box.focus({ preventScroll: true });
            box.scrollIntoView({ block: 'center' });
            return;
          }
          reading = edited!.reading;
          written = edited!.ingredients;
        }
        await library.keepRecipe(id, { ...fields, ...(reading ? { ingredients: written, reading } : {}) });
        onKept(id);
        return;
      }
      setAlready({ recipe: same, byName: !copy });
    } catch {
      // unreported: keepRecipe and the copy look above each report their own failure
      setProblem({ field: null, withReading: Boolean(reading), text: 'Julia could not keep this recipe. Everything is still on this page, so press Keep to try again.' });
    }
    busy.current = false;
    setKeeping(false);
  }

  const field = (name: string) => ({
    id: `review-${name}`, name,
    'aria-invalid': problem?.field === name || undefined,
    'aria-describedby': problem?.field === name ? 'review-problem' : undefined,
  });

  const problemAt = (name: string | null) => problem && problem.field === name ? <p className={styles.importAlert} role="alert" id="review-problem">{problem.text}</p> : null;

  const stale = Boolean(read && boxes && !sameText(read.text, boxes));
  const copy = copyNote(draft.copy);
  const flagged = edited ? readingFlags(edited.reading, read!.text).length : 0;

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <form ref={form} noValidate className={styles.importForm} onKeyDown={stopEnter}
        onSubmit={event => { event.preventDefault(); keep(copyAllowed); }} onInput={() => {
          const typed = new FormData(form.current!);
          setBoxes(readingText(typed));
          onEdit(Object.fromEntries(typed));
        }}>
        <h1 className={styles.displayHeading} ref={heading} tabIndex={-1}>Check the recipe</h1>
        <p className={styles.importHint}>Fix anything that looks wrong. Nothing is saved until you press Keep.</p>
        <p role="status" className={styles.importHint}>{asking ? 'Julia is reading it… This can take up to a minute.' : ''}</p>
        {failure ? <div className={styles.importAlert} role="alert" data-testid="reading-problem"><p>{failure}</p><p>{read ? 'Your changes to the reading below are still there.' : SAFE}</p></div> : null}
        {replacing ? <p className={styles.importAlert} role="alert">Reading it again replaces your changes to what Julia read. Press the button again to go ahead.</p> : null}
        {asking || read || failure ? <div className={styles.importActions}>
          {asking ? <button type="button" className={styles.quietButton} onClick={stopAsking}>Stop</button>
            : <button ref={reread} type="button" className={styles.quietButton} disabled={keeping} onClick={readAgain}>{failure ? 'Try again' : 'Have the AI read it again'}</button>}
        </div> : null}
        {note ? <p className={styles.importNote}>{note}</p> : null}
        {doubts.length ? <div className={styles.importNote} data-testid="doubts">
          <p>{doubts.length === 1 ? 'This line is not in the recipe below. It may be a note, or a step Julia missed. If it belongs' : 'These lines are not in the recipe below. They may be notes, or steps Julia missed. If one belongs'}, copy it into a box.</p>
          <ul>{doubts.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div> : null}
        {isWebAddress(draft.source) ? <p className={styles.importHint}>
          {copy.before}<a href={draft.source} target="_blank" rel="noopener noreferrer">{new URL(draft.source!).hostname.replace(/^www\./, '')}<span className={styles.srOnly}> (opens in a new tab)</span></a>{copy.after}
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
            <label htmlFor="review-totalMinutes">Total time</label>
          {problemAt('totalMinutes')}
            <input {...field('totalMinutes')} type="text" placeholder="45 or 1 h 30" autoComplete="off" defaultValue={draft.totalMinutes ?? ''} />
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
        {read ? <ReadingPanel {...read} edited={edited!.reading} badAmounts={edited!.badAmounts} edits={edits} onEdit={editIngredient} locked={asking || keeping} stale={stale} /> : null}
        {problemAt(null)}
        {problem?.withReading ? <p><button type="button" className={styles.quietButton} onClick={() => keep(copyAllowed, true)}>Keep the words only, without the AI reading</button></p> : null}
        {read ? <p className={styles.importHint} data-testid="keep-note">
          {stale ? `Keep saves your words only${changed ? ', not your changes to what Julia read' : ''}. Have the AI read it again to keep a reading.`
            : `Keep saves your words and this reading.${flagged ? ` There ${flagged === 1 ? 'is 1 red flag' : `are ${flagged} red flags`} above, and the reading is kept as shown.` : ''}`}
        </p> : null}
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
