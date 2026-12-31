'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { keepPracticeRecipe, readPracticeRecipes } from '../../lib/practice-library';
import { fromStoredRecipe } from '../../lib/recipe-display';
import { deletePracticeRecipe } from '../../lib/recipe-delete';
import type { Draft } from '../../lib/recipe-edit';
import type { RecipeEvent } from '../../lib/recipe-events';
import { updatePracticeRecipe } from '../../lib/recipe-update';
import { PracticeShoppingProvider } from '../shopping/shopping-provider';
import type { LibraryRead, LibraryRecipe } from './library-read';
import styles from './recipes.module.css';

/** The one library the recipe screens use, whichever library is behind it. */
export type RecipeLibrary = {
  /** Names the library for what this browser remembers about it. */
  scope: string;
  /** Every recipe, ready to display. */
  loadLibrary: () => Promise<LibraryRecipe[]>;
  /** Tells what the list shows now and after each change, until the returned function is called. */
  followLibrary: (follower: (read: LibraryRead) => void) => () => void;
  loadRecipe: (id: string) => Promise<LibraryRecipe | null>;
  /** Stores an import once under `id`. */
  keepRecipe: (id: string, fields: Record<string, unknown>) => Promise<unknown>;
  /** Saves an edited recipe over the one kept under `id`. */
  updateRecipe: (id: string, opened: Draft, edited: Draft) => Promise<void>;
  /** Removes the recipe kept under `id`. */
  deleteRecipe: (id: string) => Promise<void>;
  /** What /api/recipe-import and /api/recipe-reading need to know who is asking. */
  importHeaders: () => Promise<Record<string, string>>;
  /** Tells the server what happened on a screen. A preview has nobody signed in to say it. */
  report: (event: RecipeEvent) => void;
};

export const RecipeSource = createContext<RecipeLibrary | null>(null);
export const useRecipeSource = () => useContext(RecipeSource)!;

// A browser that denies storage, or holds something unreadable, still gets the
// samples. Keeping a recipe there fails out loud instead.
function practiceRecipes(): LibraryRecipe[] {
  // unreported: a preview's own browser storage; there is nobody signed in to report it
  try { return readPracticeRecipes(window.localStorage).map(fromStoredRecipe); } catch { return []; }
}

// A preview's library: the samples, plus what this browser imported. It never
// mounts the household gate and never calls Firebase.
export function PracticeRecipeProvider({ dataset, children }: { dataset: { id: string; recipes: LibraryRecipe[] }; children: ReactNode }) {
  const pathname = usePathname();
  const source = useMemo((): RecipeLibrary => {
    const loadLibrary = async () => [...dataset.recipes, ...practiceRecipes()];
    return {
      scope: `demo:${dataset.id}`,
      loadLibrary,
      // Another tab of this preview keeping or deleting shows here too, as the household library does.
      followLibrary: follower => {
        const tell = () => follower({ status: 'ready', recipes: [...dataset.recipes, ...practiceRecipes()] });
        tell();
        window.addEventListener('storage', tell);
        return () => window.removeEventListener('storage', tell);
      },
      loadRecipe: async id => (await loadLibrary()).find(recipe => recipe.id === id) ?? null,
      keepRecipe: async (id, fields) => keepPracticeRecipe(window.localStorage, id, fields),
      updateRecipe: async (id, opened, edited) => updatePracticeRecipe(window.localStorage, id, opened, edited),
      deleteRecipe: async id => deletePracticeRecipe(window.localStorage, id),
      importHeaders: async () => ({}),
      report: () => {},
    };
  }, [dataset]);
  return (
    <RecipeSource.Provider value={source}>
      <PracticeShoppingProvider>{pathname === '/recipes/new' ? (
        <main className={styles.apothecaryPage}>
          <h1 className={styles.displayHeading}>Preview only</h1>
          <p>Writing a recipe by hand works in the household library, not in this preview. Import works here, and keeps recipes in this browser only.</p>
          <p><Link href="/recipes/import">Import a recipe</Link></p>
          <Link href="/recipes">Back to the Library</Link>
        </main>
      ) : children}</PracticeShoppingProvider>
    </RecipeSource.Provider>
  );
}

export function useRecipeLibrary() {
  const source = useRecipeSource();
  const [read, setRead] = useState<LibraryRead>({ status: 'loading' });
  useEffect(() => source.followLibrary(setRead), [source]);
  return read;
}

export type RecipeRead = { id?: string; status: 'loading' | 'missing' | 'error' } | { id?: string; status: 'ready'; recipe: LibraryRecipe };

export function useRecipeDetail(id: string): RecipeRead {
  const source = useRecipeSource();
  const [read, setRead] = useState<RecipeRead>({ status: 'loading' });
  useEffect(() => {
    let current = true;
    source.loadRecipe(id).then(
      recipe => { if (current) setRead(recipe ? { id, status: 'ready', recipe } : { id, status: 'missing' }); },
      () => { if (current) setRead({ id, status: 'error' }); },
    );
    return () => { current = false; };
  }, [source, id]);
  return read.id === id ? read : { status: 'loading' };
}
