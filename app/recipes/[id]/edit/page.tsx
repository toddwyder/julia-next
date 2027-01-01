'use client';

import { use, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { addedIngredient, addedStep, draftOf, fieldsToSave, shownIcon, type Draft, type Fields, type IngredientEdit, type IngredientRow, type StepRow } from '../../../../lib/recipe-edit';
import { isHeading } from '../../../../lib/recipe-reading/shape';
import GrowingBox from '../../growing-box';
import IngredientFields from '../../import/ingredient-fields';
import { useRecipeSource } from '../../recipe-provider';
import styles from '../../recipes.module.css';

type Opened = { status: 'loading' | 'missing' | 'error' } | { status: 'ready'; draft: Draft; kept: Draft };

const PROBLEMS = {
  loading: 'Loading recipe archive...',
  missing: 'There is no kept recipe to edit here.',
  error: 'Julia could not reach the recipe library. Check the connection and try again.',
};

// Enter in a one-line box would press Save, and a step is one line.
function stopEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && ['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) event.preventDefault();
}

export default function EditRecipePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const library = useRecipeSource();
  const router = useRouter();
  const [opened, setOpened] = useState<Opened>({ status: 'loading' });
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const added = useRef(0);
  const recipePage = `/recipes/${id}`;

  // Next keeps a page it has left, state and all. What was typed and not saved
  // goes when the page is left, so Edit always opens what is kept.
  useLayoutEffect(() => () => {
    setOpened({ status: 'loading' });
    setProblem(null);
    setSaving(false);
    busy.current = false;
  }, []);

  useEffect(() => {
    let current = true;
    library.loadRecipe(id).then(
      recipe => {
        if (!current) return;
        if (recipe?.origin !== 'household') return setOpened({ status: 'missing' });
        const { ingredients, steps, yield: made, reading } = recipe.content as Omit<Fields, 'title'>;
        const kept = draftOf(recipe.title, { ingredients, steps, yield: made, totalMinutes: recipe.totalMinutes, reading });
        setOpened({ status: 'ready', draft: kept, kept });
      },
      () => { if (current) setOpened({ status: 'error' }); },
    );
    return () => { current = false; };
  }, [library, id]);

  if (opened.status !== 'ready') return <main className={styles.apothecaryPage}>
    <p role={opened.status === 'error' ? 'alert' : 'status'}>{PROBLEMS[opened.status]}</p>
    <Link href={recipePage}>Back to the recipe</Link>
  </main>;

  const { draft, kept } = opened;
  const change = (changes: Partial<Draft>) => {
    setProblem(null);
    setOpened({ status: 'ready', draft: { ...draft, ...changes }, kept });
  };
  const newKey = () => `new-${Date.now().toString(36)}-${added.current++}`;
  const setIngredient = (key: string, words: string) => change({ ingredients: draft.ingredients.map(row => (row.key === key ? { ...row, words } : row)) });
  const setStep = (key: string, words: string) => change({ steps: draft.steps.map(row => (row.key === key ? { ...row, words } : row)) });
  const editIngredient = (ingredientId: string, changes: IngredientEdit) =>
    change({ edits: { ...draft.edits, [ingredientId]: { ...draft.edits[ingredientId], ...changes } } });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const checked = fieldsToSave(draft);
    if ('problem' in checked) return setProblem(checked.problem);
    busy.current = true;
    setSaving(true);
    // With no connection the store may not answer for a long time, or at all, so say it now.
    if (!navigator.onLine) library.report({ action: 'save', outcome: 'turned-away', code: 'offline' });
    setProblem(null);
    try {
      await library.updateRecipe(id, kept, draft);
    } catch {
      // unreported: updateRecipe reports its own failure
      busy.current = false;
      setSaving(false);
      return setProblem('Julia could not save your changes. They are still on this page, so press Save to try again.');
    }
    router.replace(recipePage);
  }

  const remove = (label: string, onClick: () => void) =>
    <button type="button" className={styles.quietButton} aria-label={`Remove ${label}`} onClick={onClick}>Remove</button>;

  const ingredientLine = (row: IngredientRow, number: number) => {
    const without = () => change({ ingredients: draft.ingredients.filter(other => other.key !== row.key) });
    const label = row.added ? `new ingredient ${number}` : row.words;
    if (row.read && !isHeading(row.read)) {
      const edit = draft.edits[row.read.id] ?? {};
      return <li key={row.key}>
        {row.added ? null : <p className={styles.readingWritten}>{row.words}</p>}
        <IngredientFields label={label} ingredient={row.read} edit={edit} icon={shownIcon(row, edit)} disabled={saving} onChange={changes => editIngredient(row.read!.id, changes)} />
        {row.read.notes ? <p className={styles.readingNotes}>Note: {row.read.notes}</p> : null}
        {remove(label, without)}
      </li>;
    }
    const title = row.read ? 'Heading' : `Ingredient ${number}`;
    return <li key={row.key}>
      <div className={styles.importField}>
        <label htmlFor={`edit-${row.key}`}>{title}</label>
        <input id={`edit-${row.key}`} type="text" autoComplete="off" value={row.words} disabled={saving} onChange={event => setIngredient(row.key, event.target.value)} />
      </div>
      {remove(label, without)}
    </li>;
  };

  const stepLine = (row: StepRow, number: number) => <li key={row.key}>
    <div className={styles.importField}>
      <label htmlFor={`edit-${row.key}`}>Step {number}</label>
      <GrowingBox id={`edit-${row.key}`} value={row.words} disabled={saving} onChange={event => setStep(row.key, event.target.value)} />
    </div>
    {remove(`step ${number}`, () => change({ steps: draft.steps.filter(other => other.key !== row.key) }))}
  </li>;

  const shownIngredients = draft.ingredients.filter(row => !row.blank);
  const shownSteps = draft.steps.filter(row => !row.blank);

  return <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
    <form noValidate className={styles.importForm} onKeyDown={stopEnter} onSubmit={save}>
      <h1 className={styles.displayHeading}>Edit the recipe</h1>
      <p className={styles.importHint}>Nothing changes until you press Save.</p>
      <div className={styles.importField}>
        <label htmlFor="edit-title">Title</label>
        <input id="edit-title" type="text" autoComplete="off" value={draft.title} disabled={saving} onChange={event => change({ title: event.target.value })} />
      </div>

      <div className={styles.importField}>
        <label htmlFor="edit-servings">Servings</label>
        <input id="edit-servings" type="text" inputMode="decimal" autoComplete="off" aria-describedby={draft.yield ? 'edit-servings-kept' : undefined} value={draft.servings} disabled={saving} onChange={event => change({ servings: event.target.value })} />
        {draft.yield ? <p id="edit-servings-kept" className={styles.importHint}>Now: {draft.yield}</p> : null}
      </div>
      <div className={styles.importField}>
        <label htmlFor="edit-time">Total time</label>
        <input id="edit-time" type="text" autoComplete="off" placeholder="45 or 1 h 30" value={draft.time} disabled={saving} onChange={event => change({ time: event.target.value })} />
      </div>

      <h2 className={styles.editHeading}>Ingredients</h2>
      {draft.hasReading ? null : <p className={styles.importHint}>Julia has not read this recipe, so each ingredient is edited as one line.</p>}
      <ul className={`${styles.readingLines} ${styles.editLines}`}>{shownIngredients.map((row, index) => ingredientLine(row, index + 1))}</ul>
      <p><button type="button" className={styles.quietButton} disabled={saving} onClick={() => change({ ingredients: [...draft.ingredients, addedIngredient(draft, newKey())] })}>Add ingredient</button></p>

      <h2 className={styles.editHeading}>Preparation</h2>
      <ul className={`${styles.readingLines} ${styles.editLines}`}>{shownSteps.map((row, index) => stepLine(row, index + 1))}</ul>
      <p><button type="button" className={styles.quietButton} disabled={saving} onClick={() => change({ steps: [...draft.steps, addedStep(newKey())] })}>Add step</button></p>

      {problem ? <p className={styles.importAlert} role="alert">{problem}</p> : null}
      <div className={styles.importActions}>
        <button type="submit" className={styles.solidButton} aria-disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
        <button type="button" className={styles.quietButton} disabled={saving} onClick={() => router.replace(recipePage)}>Cancel</button>
      </div>
    </form>
  </main>;
}
