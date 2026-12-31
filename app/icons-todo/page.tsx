'use client';

import { useState } from 'react';
import Link from 'next/link';
import { missingIcons, missingIconsText } from '../../lib/missing-icons';
import type { LibraryRead } from '../recipes/library-read';
import { useRecipeLibrary } from '../recipes/recipe-provider';
import styles from '../recipes/recipes.module.css';

export default function IconsTodoPage() {
  const read = useRecipeLibrary() as LibraryRead;
  const [copied, setCopied] = useState('');
  const list = 'recipes' in read && read.recipes ? missingIcons(read.recipes) : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(missingIconsText(list ?? []));
      setCopied('Copied.');
    } catch {
      // unreported: the person is told to copy by hand, and nothing is lost
      setCopied('This browser would not copy. Select the list and copy it by hand.');
    }
  }

  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <Link className={styles.backLink} href="/settings">← Settings</Link>
      <h1 className={styles.displayHeading}>Icons to make</h1>
      {read.status === 'loading' ? <p role="status">Loading recipe archive...</p> : null}
      {read.status === 'error' ? <p role="alert">Julia could not reach the recipe library. Check the connection and try again.</p> : null}
      {list && !list.length ? <p>No icons are missing from the recipes the AI has read.</p> : null}
      {list?.length ? <>
        <p className={styles.importHint}>Ingredients that show the basket, with how often each comes up.</p>
        <ul className={styles.todoList} aria-label="Icons to make">
          {list.map(({ name, count }) => <li key={name}><span>{name}</span><strong>{count}</strong></li>)}
        </ul>
        <div className={styles.importActions}>
          <button type="button" className={styles.quietButton} onClick={copy}>Copy list</button>
        </div>
        <p role="status" className={styles.importHint}>{copied}</p>
      </> : null}
    </main>
  );
}
