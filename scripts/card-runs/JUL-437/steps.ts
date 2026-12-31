// The fault seen on the live site: Well Plated's roasted broccoli writes "Pinch red pepper flakes
// (optional)", which the recipe page read back as "red pepper flakes, pinch, optional". BBC Good
// Food's hollandaise writes a second one, "pinch of cayenne pepper". Both are read on the recipe
// page in every unit, at the recipe's own servings and doubled, then once at phone size.
import type { Steps } from '../../card-run.ts';

const RECIPES = [
  { link: 'https://www.wellplated.com/roasted-broccoli/', what: 'red pepper flakes', want: /^a pinch of red pepper flakes, optional$/i },
  { link: 'https://www.bbcgoodfood.com/recipes/hollandaise-sauce', what: 'cayenne', want: /^a pinch of cayenne( pepper)?$/i },
];

export default (async ({ page, keep, see, say }) => {
  const group = (name: string) => page.getByRole('group', { name });
  for (const { link, what, want } of RECIPES) {
    await keep(link);
    const recipe = page.url();
    const views = ['As written', 'Metric', 'Imperial'].flatMap(units => ['Original', 'Double'].map(size => ({ units, size, phone: false })));
    for (const { units, size, phone } of [...views, { units: 'As written', size: 'Double', phone: true }]) {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1000, height: 900 });
      await page.goto(recipe);
      await page.getByTestId('recipe-title').waitFor();
      await group('Units').getByRole('button', { name: units }).click();
      if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
      const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first();
      await row.waitFor();
      const said = (await row.innerText()).replace(/\s+/g, ' ').trim();
      const view = `${units}, ${size.toLowerCase()}${phone ? ', phone size' : ''}`;
      say(`  ${view}: ${said}`);
      await see(`${view}: the ${what} row reads amount first as one phrase`, want.test(said));
    }
  }
}) satisfies Steps;
