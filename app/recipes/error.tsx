'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

import { errorCode } from '../../lib/report-recipe-event';
import { useRecipeSource } from './recipe-provider';
import styles from './recipes.module.css';

// A screen that fails to draw is told, with where it was and the kind of error, never its words.
export default function ScreenError({ error }: { error: unknown }) {
  const library = useRecipeSource();
  const screen = usePathname().split('/')[1];
  // Development runs an effect twice; one crash is one report.
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    library.report({ action: 'screen', outcome: 'failed', code: `${screen}/${errorCode({ name: (error as Error | null)?.name })}` });
  }, []);
  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <div className={styles.importAlert} role="alert"><p>This screen stopped working.</p></div>
      <p><button type="button" className={styles.solidButton} onClick={() => window.location.reload()}>Try again</button></p>
    </main>
  );
}
