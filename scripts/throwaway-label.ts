export type Recipe = { title: string; servings?: number };

export function recipeLabel(recipe: Recipe): string {
  const { title, servings } = recipe;
  if (!servings) return title;
  return `${title} (serves ${servings})`;
}
