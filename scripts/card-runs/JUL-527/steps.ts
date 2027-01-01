// Opening the recipe list reads only what changed. The household sees nothing new, so the case is
// that they keep, edit, delete and search a real recipe as before, and, on the live site, that a
// reload tells the server it read only what changed: the app reports how many recipes each opening
// fetched (lib/recipe-index.ts). A preview has no household library, so only the first half is
// claimed there. The recipe kept here is deleted again; nothing else is touched.
import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';

const BREAD = 'https://www.kingarthurbaking.com/recipes/banana-bread-recipe';
const KEPT = /\/recipes\/(?!import)[^/]+$/;

export default (async ({ page, base, see, say, keep }) => {
  const loads: { outcome: string; code?: string; count?: number }[] = [];
  page.on('request', request => {
    if (!request.url().endsWith('/api/recipe-events')) return;
    const event = request.postDataJSON();
    if (event.action === 'load') loads.push({ outcome: event.outcome, code: event.code, count: event.count });
  });
  const rows = page.locator('ul[aria-label="Recipes"] li');
  const list = async () => {
    await page.goto(`${base}/recipes`);
    await page.getByRole('status').filter({ hasText: /^\d+ recipes$/ }).waitFor();
  };
  const named = (title: string) => rows.getByRole('link', { name: title, exact: true });

  await list();
  await list();
  if (base === LIVE) {
    loads.length = 0;
    await list();
    await page.waitForTimeout(3000);
    say(`  the reload reported: ${JSON.stringify(loads)}`);
    await see('A reload of the list reads only what changed, not the whole library', loads.length > 0 && loads.every(load => load.outcome === 'ok' && load.code === 'changed' && load.count === 0));
  }

  let recipe = '';
  try {
    // The library may already hold this recipe from an earlier run, and then Julia asks first.
    await keep(BREAD).catch(async error => {
      const too = page.getByRole('button', { name: 'Keep this one too' });
      if (!await too.count()) throw error;
      await too.click();
      await page.waitForURL(KEPT, { timeout: 30_000 });
      await page.getByTestId('recipe-title').waitFor();
    });
    recipe = page.url();
    const title = `JUL-527 bread ${Date.now()}`;
    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByTestId('recipe-title').filter({ hasText: title }).waitFor();
    await list();
    await see('The recipe just kept and renamed is in the list under its new name', await named(title).count() === 1);
    await page.getByLabel('Search your collection').fill(title);
    await see('Searching for it finds that one recipe', await rows.count() === 1);
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
    recipe = '';
    await list();
    await see('Deleted, it is gone from the list', await named(title).count() === 0);
  } finally {
    // A run that stopped part way leaves no recipe behind.
    if (KEPT.test(recipe)) {
      await page.goto(recipe);
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('button', { name: 'Delete recipe' }).click();
      await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
    }
  }
}) satisfies Steps;
