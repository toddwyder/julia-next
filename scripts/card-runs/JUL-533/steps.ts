// JUL-533 marks log lines, which no screen shows. This run is the ordinary use the change must not
// break: import a real recipe and keep it, then open it and see its title and an ingredient.
import type { Steps } from '../../card-run.ts';

export default (async ({ page, base, keep, see, say }) => {
  await keep('https://www.recipetineats.com/chicken-fajitas/');
  const kept = new URL(page.url()).pathname;
  try {
    await page.goto(`${base}${kept}`);
    const title = page.getByTestId('recipe-title');
    const ingredient = page.getByTestId('recipe-ingredients').filter({ hasText: /tortilla/i }).first();
    const shown = await Promise.all([title, ingredient].map(one => one.waitFor({ timeout: 30_000 }).then(() => true, () => false)));
    await see('The imported recipe opens with its title and an ingredient', shown.every(Boolean) && /fajita/i.test(await title.innerText()));
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(`${base}${kept}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say('  cleaned up: the kept recipe is deleted');
  }
}) satisfies Steps;
