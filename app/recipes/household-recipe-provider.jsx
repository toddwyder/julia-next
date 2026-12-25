'use client';

import { useMemo } from 'react';
import { getRecipe, listRecipes, saveRecipe } from '../../lib/recipes';
import { fromStoredRecipe } from '../../lib/recipe-display';
import { errorCode, reportRecipeEvent } from '../../lib/report-recipe-event';
import { useHousehold } from './household-gate';
import { RecipeSource } from './recipe-provider';

export default function HouseholdRecipeProvider({ children }) {
  const { db, user } = useHousehold();
  const source = useMemo(() => ({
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
    importHeaders: async () => ({ Authorization: `Bearer ${await user.getIdToken()}` }),
  }), [db, user]);
  return <RecipeSource.Provider value={source}>{children}</RecipeSource.Provider>;
}
