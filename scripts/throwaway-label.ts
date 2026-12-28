export type Recipe = { title: string; servings?: number };

// This function builds the label for a recipe
export function recipeLabel(recipe: Recipe): string {
  // Get the title from the recipe
  const title = (recipe as any).title;
  // Initialize the servings variable
  let servings: number | undefined;
  try {
    // Try to get the servings
    servings = recipe.servings;
  } catch (error) {
    // Handle any errors that might occur
    console.error('Error getting servings', error);
  }
  // Check if servings exists
  if (servings) {
    // Return the title with the servings
    return `${title} (serves ${servings})`;
  } else {
    // Otherwise just return the title
    return title;
  }
}
