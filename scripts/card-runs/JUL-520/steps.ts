// JUL-520: web pages and scans lose the space in "1 1/2". An ordinary pancake recipe pasted with
// "11/2 cups" (and the same with the other fraction slash) must show 1 1/2 cups on the review screen
// and on the kept recipe, and 3 cups when doubled. The amount in its method is put back too, and
// its ordinary fractions stay as written.
import { awaitReview, keepReviewed, pasteAndRead, type Steps } from '../../card-run.ts';

const RECIPE = `Buttermilk Pancakes
Serves 4

Ingredients
11/2 cups all-purpose flour
11⁄2 cups milk
3/4 cup buttermilk
1/2 teaspoon salt
15/16 ounce baking powder
2 eggs

Method
Whisk the flour, baking powder and salt together.
Add the milk, buttermilk and eggs, and stir until just combined.
Rest the batter for 11/2 hours, then cook on a hot griddle.`;

export default (async ({ page, base, see, say }) => {
  await pasteAndRead(page, base, RECIPE);
  await awaitReview(page);
  const ingredients = await page.locator('#review-ingredients').inputValue();
  const lines = ingredients.split('\n');
  say(`  review ingredients: ${lines.join(' | ')}`);
  await see('The review screen says 1 1/2 cups of flour', lines.includes('1 1/2 cups all-purpose flour'));
  await see('The review screen says 1 1/2 cups of milk, pasted with the other fraction slash', lines.includes('1 1/2 cups milk'));
  await see('The review screen keeps 3/4, 1/2 and 15/16 as written',
    ['3/4 cup buttermilk', '1/2 teaspoon salt', '15/16 ounce baking powder'].every(line => lines.includes(line)));
  const steps = (await page.locator('#review-steps').inputValue()).split('\n');
  say(`  review steps: ${steps.join(' | ')}`);
  await see('The review screen says to rest the batter for 1 1/2 hours', steps.includes('Rest the batter for 1 1/2 hours, then cook on a hot griddle.'));

  await keepReviewed(page);
  const recipe = page.url();
  try {
    const shown = async () => {
      const list = page.getByTestId('recipe-ingredients').first();
      await list.waitFor();
      const text = (await list.innerText()).replace(/\s+/g, ' ');
      say(`  recipe page ingredients: ${text}`);
      return text;
    };
    await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'As written' }).click();
    const saved = await shown();
    await see('The kept recipe says 1½ cups twice', (saved.match(/(?<!\d)(1 1\/2|1 ?½) cups/g) ?? []).length === 2);
    await page.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
    const doubled = await shown();
    await see('Doubled, the recipe says 3 cups of flour and 3 cups of milk', (doubled.match(/(?<![\d/])3 cups/g) ?? []).length === 2);
  } finally {
    // The test household is shared, and a kept copy would stop the next run at Keep.
    await page.goto(recipe);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
  }
}) satisfies Steps;
