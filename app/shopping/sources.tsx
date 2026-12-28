'use client';

import { useState } from 'react';
import { sourcesOf, type ShoppingItem } from '../../lib/shopping/list';
import styles from './shopping.module.css';

/** The recipes a row of the list came from, shown when asked. Nothing for a typed row. */
export default function Sources({ items, name }: { items: ShoppingItem[]; name: string }) {
  const [open, setOpen] = useState(false);
  const sources = sourcesOf(items);
  if (!sources.length) return null;
  const recipes = new Set(items.map(item => item.recipeId).filter(Boolean)).size;
  return (
    <div className={styles.sources}>
      <button type="button" aria-expanded={open} aria-label={`Recipes for ${name}`} onClick={() => setOpen(!open)}>
        {recipes === 1 ? 'From 1 recipe' : `From ${recipes} recipes`}
      </button>
      {open ? <ul>{sources.map(source => <li key={source.id}>{source.recipe}{source.amount ? `: ${source.amount}` : ''}</li>)}</ul> : null}
    </div>
  );
}
