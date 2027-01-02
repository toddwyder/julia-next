'use client';

import { useState } from 'react';
import { sourcesOf, type ShoppingItem } from '../../lib/shopping/list';
import styles from './shopping.module.css';

/** How many different recipes a row came from. The same recipe added twice is one. */
const recipesOf = (items: ShoppingItem[]) => new Set(items.map(item => item.recipeId).filter(Boolean)).size;

/** The recipe's name, where a row came from one alone. It is part of the line, so a tap on it ticks. */
export function OneRecipe({ items }: { items: ShoppingItem[] }) {
  return recipesOf(items) === 1 ? <em className={styles.recipeName}>{sourcesOf(items)[0]?.recipe}</em> : null;
}

/** The recipes of a row that came from several, shown when asked. */
export function ManyRecipes({ items, name }: { items: ShoppingItem[]; name: string }) {
  const [open, setOpen] = useState(false);
  const recipes = recipesOf(items);
  if (recipes < 2) return null;
  return (
    <div className={styles.manyRecipes}>
      <button type="button" aria-expanded={open} aria-label={`Recipes for ${name}`} onClick={() => setOpen(!open)}>
        {recipes} recipes
      </button>
      {open ? <ul>{sourcesOf(items).map(source => <li key={source.id}>{source.recipe}{source.amount ? `: ${source.amount}` : ''}</li>)}</ul> : null}
    </div>
  );
}
