import type { fromStoredRecipe } from '../../lib/recipe-display';

export type LibraryRecipe = ReturnType<typeof fromStoredRecipe>;

/** What `useRecipeLibrary` answers. */
export type LibraryRead =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; recipes: LibraryRecipe[] };
