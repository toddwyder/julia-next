import { Suspense, type ReactNode } from 'react';
import { connection } from 'next/server';
import { recipePreviewEnabled } from '../../lib/recipe-preview-mode';
import styles from '../apothecary.module.css';
import { PracticeShoppingProvider } from './shopping-provider';

// A preview keeps a practice list in the browser and never calls Firebase; everywhere else the
// list is the household's, behind the same door as the recipes.
async function ShoppingScope({ children }: { children: ReactNode }) {
  await connection();
  if (recipePreviewEnabled(process.env)) return <PracticeShoppingProvider>{children}</PracticeShoppingProvider>;
  const [{ default: HouseholdGate }, { default: HouseholdShoppingProvider }] = await Promise.all([
    import('../recipes/household-gate'), import('./household-shopping-provider'),
  ]);
  return <HouseholdGate><HouseholdShoppingProvider>{children}</HouseholdShoppingProvider></HouseholdGate>;
}

export default function ShoppingLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p className={styles.opening} role="status">Opening the shopping list...</p>}>
      <ShoppingScope>{children}</ShoppingScope>
    </Suspense>
  );
}
