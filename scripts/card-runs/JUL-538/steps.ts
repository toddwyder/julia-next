// JUL-538: a cook types a recipe's servings and total time. Keeps a real recipe, sets both on Edit,
// finds it under "Under 30 minutes", empties the time, then types a recipe in. The sentence numbers
// are the done list's.
import type { Steps } from '../../card-run.ts';

const shown = (locator: { waitFor(options: { timeout: number }): Promise<void> }, timeout = 15_000) =>
  locator.waitFor({ timeout }).then(() => true, () => false);

export default (async ({ page, base, keep, see, say }) => {
  await keep('https://www.recipetineats.com/chicken-fajitas/');
  const kept = new URL(page.url()).pathname;
  const title = (await page.getByTestId('recipe-title').innerText()).trim();
  const servings = page.getByLabel('Servings', { exact: true });
  const time = page.getByLabel('Total time', { exact: true });
  const save = async (minutes: string, made?: string) => {
    await page.goto(`${base}${kept}/edit`);
    await time.fill(minutes);
    if (made) await servings.fill(made);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForURL(url => url.pathname === kept, { timeout: 30_000 });
  };
  // The line under the title, where the recipe page says its servings and time. Never the whole
  // page: a step may name minutes of its own.
  const fact = (words: string | RegExp) => page.locator('[data-testid="recipe-title"] ~ div > p').getByText(words, { exact: true });
  const underThirty = async () => {
    await page.goto(`${base}/recipes`);
    await page.getByRole('switch', { name: 'Under 30 minutes' }).check();
    return shown(page.locator('ul[aria-label="Recipes"] li').filter({ hasText: title }).first(), 10_000);
  };
  /** Deletes the recipe the page is on. */
  const remove = async () => {
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
  };
  // A title of this run's own, so that cleaning up never takes another run's recipe.
  const typedTitle = `Card run JUL-538, typed ${Date.now()}`;
  let typed = false;
  const removeTyped = async () => {
    await page.goto(`${base}/recipes`);
    const link = page.locator('ul[aria-label="Recipes"] li').filter({ hasText: typedTitle }).getByRole('link').first();
    if (!await shown(link, 30_000)) return say('  no typed recipe in the library to delete');
    await link.click();
    await page.getByTestId('recipe-title').filter({ hasText: typedTitle }).waitFor({ timeout: 30_000 });
    await remove();
    say('  cleaned up: the typed recipe is deleted');
  };
  try {
    await page.goto(`${base}${kept}/edit`);
    await shown(page.getByRole('heading', { name: 'Edit the recipe' }), 30_000);
    const boxes = await shown(time, 5_000) && await servings.isVisible();
    await see(2, boxes, 'Edit', boxes ? 'boxes for servings and total time' : 'no box for the total time');
    if (!boxes) return;
    await save('1 h 30');
    await see(2, await shown(fact('90 min')), '1 h 30 typed on Edit', 'the recipe page says 90 min');
    await save('20', '7');
    await see(1, await shown(fact('20 min')), 'time 20 saved', 'the recipe page says 20 min');
    await see(2, await shown(fact('Serves 7')), 'servings 7 typed on Edit', 'the recipe page says Serves 7');
    await see(3, await underThirty(), 'Under 30 minutes on', 'the recipe is listed');
    await save('');
    await shown(page.getByTestId('recipe-title'));
    await see(4, await fact(/^\d+ min$/).count() === 0, 'time box emptied', 'the recipe page shows no time');
    await page.goto(`${base}/recipes/new`);
    await shown(page.locator('main h1'), 30_000);
    // A preview keeps no typed recipes, so this screen is looked at only where it exists.
    if (await page.getByRole('heading', { name: 'Preview only' }).isVisible()) say('  /recipes/new is not offered on a preview');
    else {
      // Typing one in is the other half of sentence 2: saved, shown with its time, then deleted.
      await page.getByLabel('Recipe Title').fill(typedTitle);
      await servings.fill('3');
      await time.fill('1 h 30');
      typed = true;
      await page.getByRole('button', { name: 'Save Recipe' }).click();
      const saved = await shown(fact('90 min'), 30_000) && await shown(fact('Serves 3'), 5_000);
      await see(2, saved, 'typed a recipe in and pressed Save Recipe', 'the recipe page says 90 min and Serves 3');
    }
  } finally {
    // The test household is shared, so what this run kept or typed goes again, each whatever becomes of the other.
    try {
      if (typed) await removeTyped();
    } finally {
      await page.goto(`${base}${kept}`);
      await remove();
      say('  cleaned up: the kept recipe is deleted');
    }
  }
}) satisfies Steps;
