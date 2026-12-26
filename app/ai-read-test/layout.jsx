// TEMPORARY household test: see lib/ai-read-test/read-recipe.js.
// The same sign-in as the recipe screens, which is what gives the page the
// headers its route asks for.
import { Suspense } from 'react';

import RecipeScope from '../recipes/recipe-scope';

export const metadata = { title: 'Julia: temporary AI reading test', robots: { index: false, follow: false } };

export default function AiReadTestLayout({ children }) {
  return (
    <Suspense fallback={<p className="vintage-column" role="status">Opening the test page...</p>}>
      <RecipeScope>{children}</RecipeScope>
    </Suspense>
  );
}
