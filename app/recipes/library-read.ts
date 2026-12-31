import type { fromStoredRecipe } from '../../lib/recipe-display';

export type LibraryRecipe = ReturnType<typeof fromStoredRecipe>;

/** What `useRecipeLibrary` answers. An error keeps the recipes already shown. */
export type LibraryRead =
  | { status: 'loading' }
  | { status: 'error'; recipes?: LibraryRecipe[] }
  | { status: 'ready'; recipes: LibraryRecipe[] };
