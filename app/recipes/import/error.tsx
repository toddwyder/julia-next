'use client';

import { useEffect, useRef } from 'react';

import { useRecipeSource } from '../recipe-provider';
import styles from '../recipes.module.css';

// Without this, a screen that fails to draw leaves a bare page and nothing in the log.
export default function ImportError() {
  const library = useRecipeSource();
  // Development runs an effect twice; one crash is one report.
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    library.report({ action: 'import', outcome: 'failed', code: 'screen-crashed' });
  }, []);
  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Import a recipe</h1>
      <div className={styles.importAlert} role="alert"><p>This screen stopped working. Nothing was saved.</p></div>
      <p><button type="button" className={styles.solidButton} onClick={() => window.location.assign('/recipes/import')}>Start again</button></p>
    </main>
  );
}
