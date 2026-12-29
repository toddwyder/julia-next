'use client';

import { useEffect, useRef } from 'react';

import { errorCode } from '../../lib/report-recipe-event';
import { useShoppingSource } from './shopping-provider';
import styles from './shopping.module.css';

// A list that fails to draw is told, with the kind of error, never its words.
export default function ShoppingError({ error }: { error: unknown }) {
  const source = useShoppingSource();
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current || !source) return;
    reported.current = true;
    source.report('screen', { code: `shopping/${errorCode({ name: (error as Error | null)?.name })}` });
  }, [source]);
  return (
    <main className={styles.page}>
      <p className={styles.problem} role="alert">The shopping list stopped working.</p>
      <p><button type="button" className={styles.clear} onClick={() => window.location.reload()}>Try again</button></p>
    </main>
  );
}
