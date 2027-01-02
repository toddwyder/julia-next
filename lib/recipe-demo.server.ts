import 'server-only';
import { demoMode } from './demo-mode';

export async function loadPreviewRecipes() {
  if (!demoMode(process.env)) return null;
  const { demoRecipes, datasetId } = await import('./recipe-demo-data.js');
  const { validateDemoRecipes, decodeDemoRecipe } = await import('./recipe-display.js');
  return { id: datasetId, recipes: validateDemoRecipes(demoRecipes).map(decodeDemoRecipe) };
}
