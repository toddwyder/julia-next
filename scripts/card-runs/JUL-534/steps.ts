// An invented recipe, pasted as text: amounts written in cups and spoons and again in grams
// ("1 cup plus 2 tbsp/160g"), the same of a range, and amounts that really are added together. In
// Metric the first two must never read as a sum, at any size, on the recipe page and in cook mode,
// and the real sums must stay.
import type { Steps } from '../../card-run.ts';

const RECIPE = `Two Measure Loaf
Serves 4

Ingredients
1 cup plus 2 tbsp/160g rye flour
¾ cup plus 1 tbsp/185g unsalted butter, softened
½ cup to ½ cup plus 2 tablespoons (110g to 140g) warm milk
1 cup sugar, plus 2 tbsp for the top
1 tablespoon plus 1 teaspoon white vinegar

Method
1. Beat the butter and the sugar, then stir in the rye flour, the milk and the vinegar.
2. Bake for 40 minutes.`;

export default (async ({ page, keep, see, say }) => {
  await keep(RECIPE);
  const kept = new URL(page.url()).pathname;
  // "237 ml plus 160 g" and "½ cup plus 110g".
  const sum = /(ml|g|cups?|tbsp|tsp|tablespoons?|teaspoons?)\s*(plus|\+)\s*[\d½¼¾⅓⅔⅛]/i;
  const twice = [/rye flour/i, /butter/i, /milk/i];
  // `rows` are what a list shows; a line that is not there at all counts against it.
  const judge = async (where: string, testId: string, cooking = false) => {
    const rows = (await page.getByTestId(testId).first().locator('li').allInnerTexts()).map(row => row.replace(/\s+/g, ' '));
    say(`  ${where}: ${rows.join(' | ')}`);
    const of = (name: RegExp) => rows.find(row => name.test(row)) ?? '';
    await see(1, twice.every(name => of(name) && !sum.test(of(name))));
    // Cook mode names the divided sugar with no amount. The vinegar's sum may be shown as one total.
    await see(2, (cooking || /plus [\d½¼¾]+ ?(ml|g)/i.test(of(/sugar/i))) && /plus|\b(20|40) ?(ml|g)\b/i.test(of(/vinegar/i)));
  };
  try {
    await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'Metric' }).click();
    await judge('recipe page, its own size', 'recipe-ingredients');
    await page.getByRole('group', { name: 'Servings' }).getByRole('button', { name: 'Double' }).click();
    await judge('recipe page, doubled', 'recipe-ingredients');

    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const cook = page.getByRole('group', { name: 'Cook mode' });
    await cook.waitFor();
    const uses = page.getByTestId('step-ingredients').locator('li').filter({ hasText: /rye flour/i });
    const next = cook.getByRole('button', { name: 'Next', exact: true });
    while (!await uses.count() && await next.isEnabled()) await next.click();
    await judge('cook mode, doubled', 'step-ingredients', true);
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(new URL(kept, page.url()).href);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say('  cleaned up: the kept recipe is deleted');
  }
}) satisfies Steps;
