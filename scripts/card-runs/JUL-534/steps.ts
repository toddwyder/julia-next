// A public recipe that gives one amount in cups and spoons and again in grams: "¾ cup plus
// 1 Tbsp/185g unsalted butter". In Metric it must never read as two amounts to add, at any size, on
// the recipe page and in cook mode.
import type { Steps } from '../../card-run.ts';

export default (async ({ page, keep, see, say }) => {
  await keep('https://www.itsalwaysbutter.com/recipes-1/2020/5/13/ottolenghis-apricot-walnut-and-lavender-cake');
  const kept = new URL(page.url()).pathname;
  const units = page.getByRole('group', { name: 'Units' });
  const servings = page.getByRole('group', { name: 'Servings' });
  // "177 ml plus 15 ml", "185 g, 177 ml plus 185 g" and the like.
  const sum = /(ml|g|cups?|tbsp|tsp|tablespoons?|teaspoons?)\s*(plus|\+)\s*[\d½¼¾⅓⅔⅛]/i;
  const rows = async () => (await page.getByTestId('recipe-ingredients').first().locator('li').filter({ hasText: /butter|granulated sugar/i }).allInnerTexts()).map(row => row.replace(/\s+/g, ' '));
  try {
    await units.getByRole('button', { name: 'Metric' }).click();
    for (const [size, button] of [['its own size', null], ['doubled', 'Double']] as const) {
      if (button) await servings.getByRole('button', { name: button }).click();
      const shown = await rows();
      say(`  ${size}: ${shown.join(' | ')}`);
      await see(`In Metric at ${size}, the butter and sugar lines say one amount, not a sum`, shown.length >= 2 && !shown.some(row => sum.test(row)));
    }

    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const cook = page.getByRole('group', { name: 'Cook mode' });
    await cook.waitFor();
    const uses = page.getByTestId('step-ingredients').locator('li').filter({ hasText: /butter/i });
    const next = cook.getByRole('button', { name: 'Next', exact: true });
    while (!await uses.count() && await next.isEnabled()) await next.click();
    const step = await uses.count() ? (await uses.first().innerText()).replace(/\s+/g, ' ') : '';
    say(`  cook mode, doubled: ${step}`);
    await see('Doubled, the cook mode step that uses the butter says one amount, not a sum', /butter/i.test(step) && !sum.test(step));
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(new URL(kept, page.url()).href);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say('  cleaned up: the kept recipe is deleted');
  }
}) satisfies Steps;
