'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { newRecipeId as newId } from '../../../lib/recipe-record.js';
import { MAX_NAME, sameName } from '../../../lib/shopping/list';
import type { Staple } from '../../../lib/shopping/source';
import recipeStyles from '../../recipes/recipes.module.css';
import { useShoppingSource } from '../../shopping/shopping-provider';
import styles from '../../shopping/shopping.module.css';

export default function StaplesPage() {
  const source = useShoppingSource();
  const [staples, setStaples] = useState<Staple[] | null>(null);
  const [problem, setProblem] = useState('');
  const [typed, setTyped] = useState('');

  useEffect(() => source?.subscribeStaples({
    staples: setStaples,
    error: () => setProblem('Julia could not open your pantry staples.'),
  }), [source]);

  /** Sends a write without waiting for it: with no signal it settles much later. */
  const send = (write: Promise<void>) => {
    setProblem('');
    // unreported: the shopping source reports a refused write
    write.catch(() => setProblem('Julia could not save that change.'));
  };

  function add(event: FormEvent) {
    event.preventDefault();
    const name = typed.trim().slice(0, MAX_NAME).trim();
    if (!source || !name) return;
    if (!staples?.some(staple => sameName(staple.name) === sameName(name))) send(source.addStaple({ id: newId(), name, createdAt: new Date().toISOString() }));
    setTyped('');
  }

  return (
    <main className={styles.page}>
      <p><Link className={recipeStyles.backLink} href="/settings">← Settings</Link></p>
      <h1 className={styles.heading}>Pantry staples</h1>
      <p>What you always have. When you add a recipe to the shopping list, these start unticked.</p>
      <form className={styles.add} onSubmit={add}>
        <input aria-label="Add a staple" placeholder="Add a staple" value={typed} onChange={event => setTyped(event.target.value)}
          maxLength={MAX_NAME} autoComplete="off" enterKeyHint="enter" disabled={!source} />
        <button type="submit" disabled={!source || staples === null}>Add</button>
      </form>
      {problem ? <p className={styles.problem} role="alert">{problem}</p> : null}
      {staples === null && !problem ? <p className={styles.quiet} role="status">Opening your pantry staples...</p> : null}
      {staples?.length === 0 ? <p className={styles.quiet}>No staples yet.</p> : null}
      <ul aria-label="Pantry staples">
        {staples?.map(staple => (
          <li key={staple.id}>
            <div className={styles.row}>
              <span>{staple.name}</span>
              <button type="button" className={`${styles.remove} ${styles.amount}`} aria-label={`Remove ${staple.name}`} onClick={() => source && send(source.removeStaple(staple.id))}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
