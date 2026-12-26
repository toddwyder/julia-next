'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { keepPracticeRecipe, readPracticeRecipes } from '../../lib/practice-library';
import { fromStoredRecipe } from '../../lib/recipe-display';
import styles from './recipes.module.css';

/**
 * The one library the recipe screens use, whichever library is behind it.
 * @typedef {object} RecipeLibrary
 * @property {string} scope names the library for what this browser remembers about it
 * @property {() => Promise<object[]>} loadLibrary every recipe, ready to display
 * @property {(id: string) => Promise<object | null>} loadRecipe
 * @property {(id: string, fields: object) => Promise<unknown>} keepRecipe stores an import once under `id`
 * @property {() => Promise<Record<string, string>>} importHeaders what /api/recipe-import and /api/recipe-reading need to know who is asking
 */

/** @type {import('react').Context<RecipeLibrary>} */
export const RecipeSource = createContext(null);
export const useRecipeSource = () => useContext(RecipeSource);

// A browser that denies storage, or holds something unreadable, still gets the
// samples. Keeping a recipe there fails out loud instead.
function practiceRecipes() {
  try { return readPracticeRecipes(window.localStorage).map(fromStoredRecipe); } catch { return []; }
}

// A preview's library: the samples, plus what this browser imported. It never
// mounts the household gate and never calls Firebase.
export function PracticeRecipeProvider({ dataset, children }) {
  const pathname = usePathname();
  const source = useMemo(() => {
    const loadLibrary = async () => [...dataset.recipes, ...practiceRecipes()];
    return {
      scope: `demo:${dataset.id}`,
      loadLibrary,
      loadRecipe: async id => (await loadLibrary()).find(recipe => recipe.id === id) ?? null,
      keepRecipe: async (id, fields) => keepPracticeRecipe(window.localStorage, id, fields),
      importHeaders: async () => ({}),
    };
  }, [dataset]);
  return (
    <RecipeSource.Provider value={source}>
      {pathname === '/recipes/new' ? (
        <main className={styles.apothecaryPage}>
          <h1 className={styles.displayHeading}>Preview only</h1>
          <p>Writing a recipe by hand works in the household library, not in this preview. Import works here, and keeps recipes in this browser only.</p>
          <p><Link href="/recipes/import">Import a recipe</Link></p>
          <Link href="/recipes">Back to the Library</Link>
        </main>
      ) : children}
    </RecipeSource.Provider>
  );
}

export function useRecipeLibrary() {
  const source = useRecipeSource();
  const [read, setRead] = useState({ status: 'loading' });
  useEffect(() => {
    let current = true;
    source.loadLibrary().then(
      recipes => { if (current) setRead({ status: 'ready', recipes }); },
      () => { if (current) setRead({ status: 'error' }); },
    );
    return () => { current = false; };
  }, [source]);
  return read;
}

export function useRecipeDetail(id) {
  const source = useRecipeSource();
  const [read, setRead] = useState({ status: 'loading' });
  useEffect(() => {
    let current = true;
    source.loadRecipe(id).then(
      recipe => { if (current) setRead({ id, status: recipe ? 'ready' : 'missing', recipe }); },
      () => { if (current) setRead({ id, status: 'error' }); },
    );
    return () => { current = false; };
  }, [source, id]);
  return read.id === id ? read : { status: 'loading' };
}
