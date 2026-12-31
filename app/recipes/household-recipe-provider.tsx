'use client';

import { useMemo, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import { liveLibrary, type LibraryState } from '../../lib/live-library';
import { catchUp, getRecipe, librarySource, saveRecipe } from '../../lib/recipes';
import type { Recipe } from '../../lib/recipe-record.js';
import { libraryFor } from '../../lib/test-household';
import { fromStoredRecipe } from '../../lib/recipe-display';
import { updateRecipe } from '../../lib/recipe-update';
import { deleteRecipe } from '../../lib/recipe-delete';
import { errorCode, reportRecipeEvent } from '../../lib/report-recipe-event';
import HouseholdShoppingProvider from '../shopping/household-shopping-provider';
import { useHousehold } from './household-gate';
import type { LibraryRead, LibraryRecipe } from './library-read';
import { RecipeSource, type RecipeLibrary } from './recipe-provider';

// The test household (lib/test-household.ts) reads recipes of its own; firestore.rules refuses it
// the household's. Here it reads, keeps and deletes them: it cannot edit one.
async function readRecipe(db: Firestore, email: string | null, id: string) {
  const from = libraryFor(email).recipes;
  if (from === 'recipes') return getRecipe(db, id);
  const stored = await getDoc(doc(db, from, id));
  return stored.exists() ? stored.data() as Recipe : null;
}

// A failed read of one recipe is told here. The list tells its own (lib/live-library.ts).
const told = <T,>(user: User, reading: Promise<T>) => reading.catch(thrown => {
  reportRecipeEvent(user, { action: 'load', outcome: 'failed', code: errorCode(thrown) });
  throw thrown;
});

const read = (state: LibraryState<LibraryRecipe>): LibraryRead => state.status === 'ready' ? state
  : state.status === 'waiting' ? { status: 'loading' } : { status: 'error', recipes: state.recipes };

export default function HouseholdRecipeProvider({ children }: { children: ReactNode }) {
  const { db, user } = useHousehold() as unknown as { db: Firestore; user: User };
  const source = useMemo((): RecipeLibrary => {
    const from = libraryFor(user.email).recipes;
    const report = (code: string, seconds?: number) => reportRecipeEvent(user, { action: 'load', outcome: 'failed', code, ...(seconds === undefined ? {} : { count: seconds }) });
    const recipes = liveLibrary({ project: db.app.options.projectId!, user: user.uid, collection: from }, librarySource(db, from, fromStoredRecipe, report));
    return {
      scope: `household:${db.app.options.projectId}:${user.uid}`,
      loadLibrary: recipes.load,
      followLibrary: follower => recipes.follow(state => follower(read(state))),
      loadRecipe: id => told(user, readRecipe(db, user.email, id).then(stored => stored ? fromStoredRecipe(stored) : null)),
      keepRecipe: async (id, fields) => {
        try {
          const kept = await saveRecipe(db, id, fields, undefined, from);
          await catchUp(db, from, id);
          reportRecipeEvent(user, { action: 'import', outcome: 'ok' });
          return kept;
        } catch (thrown) {
          reportRecipeEvent(user, { action: 'import', outcome: 'failed', code: errorCode(thrown) });
          throw thrown;
        }
      },
      updateRecipe: async (id, opened, edited) => {
        try {
          await updateRecipe(db, id, opened, edited);
          await catchUp(db, 'recipes', id);
          reportRecipeEvent(user, { action: 'save', outcome: 'ok' });
        } catch (thrown) {
          reportRecipeEvent(user, { action: 'save', outcome: 'failed', code: errorCode(thrown) });
          throw thrown;
        }
      },
      deleteRecipe: async id => {
        try {
          await deleteRecipe(db, id, from);
          await catchUp(db, from, id);
          reportRecipeEvent(user, { action: 'delete', outcome: 'ok' });
        } catch (thrown) {
          reportRecipeEvent(user, { action: 'delete', outcome: 'failed', code: errorCode(thrown) });
          throw thrown;
        }
      },
      importHeaders: async () => ({ Authorization: `Bearer ${await user.getIdToken()}` }),
      report: event => reportRecipeEvent(user, event),
    };
  }, [db, user]);
  // The recipe screens add to the shopping list, and Settings edits the pantry staples.
  return <RecipeSource.Provider value={source}><HouseholdShoppingProvider>{children}</HouseholdShoppingProvider></RecipeSource.Provider>;
}
