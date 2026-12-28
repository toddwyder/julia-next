'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { getRecipe, listRecipes, saveRecipe } from '../../lib/recipes';
import { fromStoredRecipe } from '../../lib/recipe-display';
import { updateRecipe } from '../../lib/recipe-update';
import { errorCode, reportRecipeEvent, sendUnsentReports } from '../../lib/report-recipe-event';
import { useHousehold } from './household-gate';
import { RecipeSource, type RecipeLibrary } from './recipe-provider';

export default function HouseholdRecipeProvider({ children }: { children: ReactNode }) {
  const { db, user } = useHousehold() as unknown as { db: Firestore; user: User };
  const source = useMemo((): RecipeLibrary => ({
    scope: `household:${db.app.options.projectId}:${user.uid}`,
    loadLibrary: async () => (await listRecipes(db)).map(fromStoredRecipe),
    loadRecipe: async id => {
      const stored = await getRecipe(db, id);
      return stored ? fromStoredRecipe(stored) : null;
    },
    keepRecipe: async (id, fields) => {
      try {
        const kept = await saveRecipe(db, id, fields);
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
        reportRecipeEvent(user, { action: 'save', outcome: 'ok' });
      } catch (thrown) {
        reportRecipeEvent(user, { action: 'save', outcome: 'failed', code: errorCode(thrown) });
        throw thrown;
      }
    },
    importHeaders: async () => ({ Authorization: `Bearer ${await user.getIdToken()}` }),
    report: event => reportRecipeEvent(user, event),
  }), [db, user]);
  // Reports an earlier load or a lost connection left behind.
  useEffect(() => {
    const send = () => { sendUnsentReports(user); };
    send();
    window.addEventListener('online', send);
    return () => window.removeEventListener('online', send);
  }, [user]);
  return <RecipeSource.Provider value={source}>{children}</RecipeSource.Provider>;
}
