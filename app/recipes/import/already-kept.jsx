'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';

import { foldText } from '../../../lib/recipe-display';
import { sameSource } from '../../../lib/recipe-import';
import styles from '../recipes.module.css';

/** The recipe already in the library from this address, or undefined. */
export function findSameSource(recipes, address) {
  return address ? recipes.find(recipe => recipe.source?.url && sameSource(recipe.source.url, address)) : undefined;
}

const plain = text => foldText(text).replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

/** The recipe already in the library with the same ingredients and steps, or undefined. */
export function findSameWords(recipes, { ingredients, steps }) {
  const words = plain(`${ingredients}\n${steps}`);
  return recipes.find(({ content }) => content.kind === 'written' && plain(`${content.ingredients}\n${content.steps}`) === words);
}

/** The recipe already in the library under this name, or undefined. */
export function findSameTitle(recipes, title) {
  return recipes.find(recipe => plain(recipe.title) === plain(title));
}

export default function AlreadyKept({ recipe, byName = false, again, onAgain }) {
  const link = useRef(null);
  useEffect(() => {
    link.current?.focus({ preventScroll: true });
    link.current?.closest('[role=alert]').scrollIntoView({ block: 'center' });
  }, [recipe]);
  return <div className={styles.importAlert} role="alert">
    <p>{byName ? 'You already have a recipe with this name' : 'You already have this'}: {recipe.title}</p>
    <p><Link ref={link} href={`/recipes/${recipe.id}`}>Open the recipe you have</Link></p>
    <p><button type="button" className={styles.quietButton} onClick={onAgain}>{again}</button></p>
  </div>;
}
