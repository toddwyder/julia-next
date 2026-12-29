'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRecipeSource } from './recipe-provider';
import styles from './recipes.module.css';
import dialogStyles from '../shopping/shopping.module.css';

/** The Delete button of a kept recipe, and the question it asks before anything is deleted. */
export default function DeleteRecipe({ id, title }: { id: string; title: string }) {
  const source = useRecipeSource();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'asking' | 'deleting' | 'failed'>('asking');
  const deleting = state === 'deleting';

  // A page left with the question open does not come back with it.
  useEffect(() => {
    const asked = dialog.current;
    return () => asked?.close();
  }, []);

  function ask() {
    if (!deleting) setState('asking');
    dialog.current?.showModal();
  }

  async function confirmed() {
    setState('deleting');
    try {
      await source.deleteRecipe(id);
    } catch {
      // unreported: deleteRecipe reports its own failure
      setState('failed');
      return;
    }
    dialog.current?.close();
    router.replace('/recipes');
  }

  return <>
    <button type="button" className={styles.quietButton} onClick={ask}>Delete</button>
    <dialog ref={dialog} className={`${dialogStyles.dialog} ${styles.deleteDialog}`} aria-labelledby="delete-title"
      onCancel={event => { if (deleting) event.preventDefault(); }}>
      <h2 id="delete-title">Delete “{title}”?</h2>
      <p>It leaves the household library for everyone, and cannot be undone. Items already on the shopping list stay.</p>
      {state === 'failed' ? <p className={dialogStyles.problem} role="alert">Julia could not delete this recipe. Check the connection and try again.</p> : null}
      <div className={dialogStyles.choices}>
        <button type="button" disabled={deleting} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" disabled={deleting} className={dialogStyles.confirm} onClick={confirmed}>{deleting ? 'Deleting…' : 'Delete recipe'}</button>
      </div>
    </dialog>
  </>;
}
