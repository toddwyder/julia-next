// The test household: the one password account `pnpm smoke` signs in as (scripts/smoke.ts), with
// its own list and recipes. firestore.rules names the same address and keeps the two households apart.
// It may have recipes read on the live site, under the household's one daily limit.
export const TEST_EMAIL = 'julia-smoke@julia-test.invalid';

/** The collections that hold this account's household list, recipes, shopping list, pantry staples, aisle corrections and aisle order. */
export const libraryFor = (email: unknown) => email === TEST_EMAIL
  ? { members: 'testHousehold', recipes: 'testRecipes', recipeIndex: 'testRecipeIndex', shopping: 'testShopping', staples: 'testStaples', aisles: 'testAisles', aisleOrder: 'testAisleOrder' }
  : { members: 'household', recipes: 'recipes', recipeIndex: 'recipeIndex', shopping: 'shopping', staples: 'staples', aisles: 'aisles', aisleOrder: 'aisleOrder' };

/** Where the times of a recipe collection's writes are kept (lib/recipe-index.ts). */
export const indexFor = (recipes: string) => libraryFor(recipes === libraryFor(TEST_EMAIL).recipes ? TEST_EMAIL : null).recipeIndex;
