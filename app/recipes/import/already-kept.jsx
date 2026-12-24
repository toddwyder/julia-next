'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';

import { sameSource } from '../../../lib/recipe-import';
import styles from '../recipes.module.css';

/** The recipe already in the library from this address, or undefined. */
export function findSameSource(recipes, address) {
  return address ? recipes.find(recipe => recipe.source?.url && sameSource(recipe.source.url, address)) : undefined;
}

export default function AlreadyKept({ recipe }) {
  const link = useRef(null);
  useEffect(() => { link.current?.focus(); }, [recipe]);
  return <div className={styles.importAlert} role="alert">
    <p>You already have this: {recipe.title}</p>
    <p><Link ref={link} href={`/recipes/${recipe.id}`}>Open the recipe you have</Link></p>
  </div>;
}
