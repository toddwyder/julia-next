import { Suspense } from 'react';
import styles from '../apothecary.module.css';
import RecipeScope from './recipe-scope';

export default function RecipesLayout({ children }) {
  return (
    <Suspense fallback={<p className={styles.opening} role="status">Opening the recipe archive...</p>}>
      <RecipeScope>{children}</RecipeScope>
    </Suspense>
  );
}
