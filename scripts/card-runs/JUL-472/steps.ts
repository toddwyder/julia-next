// JUL-472: the app holds one live recipe list. A list left open in one tab follows what is kept and
// deleted in another, and going round the app asks the database for the recipes once. The recipes
// are invented for the run, read by the real AI, and deleted again. A preview has no database, so
// there the last claim holds by itself: it is the runs on the live site that show it.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';

const stamp = Date.now();
// The two have different names, ingredients and steps, so that Keep takes neither for a copy.
const dish = (name: string, filling: string) => `${name} ${stamp}
Ingredients
2 cups flour
1 cup milk
2 eggs
1 cup ${filling}
Method
Whisk the flour, milk and eggs until smooth, then fold in the ${filling}, batch ${stamp}.
Fry spoonfuls in a hot pan until golden.`;

const shown = (locator: ReturnType<Page['locator']>, state: 'visible' | 'detached' = 'visible') =>
  locator.first().waitFor({ state, timeout: 30_000 }).then(() => true, () => false);

export default (async ({ page, base, keep, see, say }) => {
  const kept: string[] = [];
  const keepNew = async (name: string, filling: string) => {
    await keep(dish(name, filling));
    kept.push(new URL(page.url()).pathname);
    return kept.at(-1)!;
  };
  const listed = (on: Page, path: string) => on.locator(`ul[aria-label="Recipes"] a[href="${path}"]`);
  const remove = async (path: string) => {
    await page.goto(`${base}${path}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    kept.splice(kept.indexOf(path), 1);
  };
  const tab = (name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();

  try {
    const first = await keepNew('Card Check Pancakes', 'blueberries');
    const other = await page.context().newPage();
    await other.goto(`${base}/recipes`);
    if (!await shown(listed(other, first))) throw new Error('the second tab never listed the recipe just kept');

    const second = await keepNew('Card Check Fritters', 'sweetcorn');
    const appeared = await shown(listed(other, second));
    await see('A recipe kept in another tab appears on the open list by itself', appeared);
    await remove(second);
    // A recipe that never appeared cannot be seen to leave.
    await see('A recipe deleted in another tab leaves the open list by itself', appeared && await shown(listed(other, second), 'detached'));
    await other.close();

    // Each time the app starts listening to the recipe collection, it says so in what it sends.
    let asked = 0;
    page.on('request', request => {
      if (!request.url().includes('/Listen/channel')) return;
      const sent = decodeURIComponent((request.postData() ?? '').replaceAll('+', ' '));
      asked += sent.split('"collectionId":"testRecipes"').length - 1;
    });
    await page.goto(`${base}/recipes`);
    await listed(page, first).waitFor();
    await page.getByRole('link', { name: 'Import', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Import a recipe' }).waitFor();
    await tab('Library');
    await listed(page, first).click();
    await page.getByTestId('recipe-title').waitFor();
    await tab('Shopping List');
    await page.getByRole('heading', { name: 'Shopping List' }).waitFor();
    await tab('Library');
    await listed(page, first).waitFor();
    await page.waitForTimeout(3000);
    say(`  asked for the recipe collection ${asked} time(s)`);
    await see('Going round the list, Import, a recipe and the shopping list asks for the recipes no more than once', asked <= 1);
  } finally {
    // The test household is shared, so what this run kept goes again.
    for (const path of kept.slice()) await remove(path).catch(() => say(`  cleaned up: ${path} IS STILL LISTED`));
  }
}) satisfies Steps;
