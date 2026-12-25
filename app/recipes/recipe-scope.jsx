import { connection } from 'next/server';
import { loadPreviewRecipes } from '../../lib/recipe-demo.server';
import { PracticeRecipeProvider } from './recipe-provider';

export default async function RecipeScope({ children }) {
  await connection();
  const dataset = await loadPreviewRecipes();
  if (dataset) return <PracticeRecipeProvider dataset={dataset}>{children}</PracticeRecipeProvider>;
  const [{ default: HouseholdGate }, { default: HouseholdRecipeProvider }] = await Promise.all([
    import('./household-gate'), import('./household-recipe-provider'),
  ]);
  return <HouseholdGate><HouseholdRecipeProvider>{children}</HouseholdRecipeProvider></HouseholdGate>;
}
