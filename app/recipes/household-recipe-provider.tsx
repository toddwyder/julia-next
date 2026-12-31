'use client';

import { useMemo, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import { getRecipe, saveRecipe } from '../../lib/recipes';
import { browserMemory, openLibrary, shelfOf } from '../../lib/recipe-index';
import type { Recipe } from '../../lib/recipe-record';
import { libraryFor } from '../../lib/test-household';
import { fromStoredRecipe } from '../../lib/recipe-display';
import { updateRecipe } from '../../lib/recipe-update';
import { deleteRecipe } from '../../lib/recipe-delete';
import { errorCode, reportRecipeEvent } from '../../lib/report-recipe-event';
import HouseholdShoppingProvider from '../shopping/household-shopping-provider';
import { useHousehold } from './household-gate';
import { RecipeSource, type RecipeLibrary } from './recipe-provider';

// The test household (lib/test-household.ts) reads recipes of its own; firestore.rules refuses it
// the household's. Here it reads, keeps, edits and deletes them.
function readRecipes(db: Firestore, user: User) {
  const from = libraryFor(user.email).recipes;
  return openLibrary(shelfOf(db, from), browserMemory(() => window.localStorage, `${db.app.options.projectId}:${user.uid}`),
    (outcome, code, count) => reportRecipeEvent(user, { action: 'load', outcome, code, ...(count === undefined ? {} : { count }) }));
}

async function readRecipe(db: Firestore, email: string | null, id: string) {
  const from = libraryFor(email).recipes;
  if (from === 'recipes') return getRecipe(db, id);
  const stored = await getDoc(doc(db, from, id));
  return stored.exists() ? stored.data() as Recipe : null;
}

// Every screen reads the library through loadLibrary and loadRecipe, so a failed read is told here once.
const told = <T,>(user: User, reading: Promise<T>) => reading.catch(thrown => {
  reportRecipeEvent(user, { action: 'load', outcome: 'failed', code: errorCode(thrown) });
  throw thrown;
});

export default function HouseholdRecipeProvider({ children }: { children: ReactNode }) {
  const { db, user } = useHousehold() as unknown as { db: Firestore; user: User };
  const source = useMemo((): RecipeLibrary => ({
    scope: `household:${db.app.options.projectId}:${user.uid}`,
    loadLibrary: () => told(user, readRecipes(db, user).then(stored => stored.map(fromStoredRecipe))),
    loadRecipe: id => told(user, readRecipe(db, user.email, id).then(stored => stored ? fromStoredRecipe(stored) : null)),
    keepRecipe: async (id, fields) => {
      try {
        const kept = await saveRecipe(db, id, fields, undefined, libraryFor(user.email).recipes);
        reportRecipeEvent(user, { action: 'import', outcome: 'ok' });
        return kept;
      } catch (thrown) {
        reportRecipeEvent(user, { action: 'import', outcome: 'failed', code: errorCode(thrown) });
        throw thrown;
      }
    },
    updateRecipe: async (id, opened, edited) => {
      try {
        await updateRecipe(db, id, opened, edited, libraryFor(user.email).recipes);
        reportRecipeEvent(user, { action: 'save', outcome: 'ok' });
      } catch (thrown) {
        reportRecipeEvent(user, { action: 'save', outcome: 'failed', code: errorCode(thrown) });
        throw thrown;
      }
    },
    deleteRecipe: async id => {
      try {
        await deleteRecipe(db, id, libraryFor(user.email).recipes);
        reportRecipeEvent(user, { action: 'delete', outcome: 'ok' });
      } catch (thrown) {
        reportRecipeEvent(user, { action: 'delete', outcome: 'failed', code: errorCode(thrown) });
        throw thrown;
      }
    },
    importHeaders: async () => ({ Authorization: `Bearer ${await user.getIdToken()}` }),
    report: event => reportRecipeEvent(user, event),
  }), [db, user]);
  // The recipe screens add to the shopping list, and Settings edits the pantry staples.
  return <RecipeSource.Provider value={source}><HouseholdShoppingProvider>{children}</HouseholdShoppingProvider></RecipeSource.Provider>;
}
