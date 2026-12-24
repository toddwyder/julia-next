'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';

import { sameSource } from '../../../lib/recipe-import';
import styles from '../recipes.module.css';

/** The recipe already in the library from this address, or undefined. */
export function findSameSource(recipes, address) {
  return address ? recipes.find(recipe => recipe.source?.url && sameSource(recipe.source.url, address)) : undefined;
}

/** The recipe already in the library under this name. */
export function findSameTitle(recipes, title) {
  const plain = text => text.trim().replace(/\s+/g, ' ').toLowerCase();
  return recipes.find(recipe => plain(recipe.title) === plain(title));
}

export default function AlreadyKept({ recipe, byName = false, again, onAgain }) {
  const link = useRef(null);
  useEffect(() => { link.current?.focus(); }, [recipe]);
  return <div className={styles.importAlert} role="alert">
    <p>{byName ? 'You already have a recipe with this name' : 'You already have this'}: {recipe.title}</p>
    <p><Link ref={link} href={`/recipes/${recipe.id}`}>Open the recipe you have</Link></p>
    <p><button type="button" className={styles.quietButton} onClick={onAgain}>{again}</button></p>
  </div>;
}
