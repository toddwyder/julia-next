// JUL-528 changes how failures are filed, which no screen shows. This run is the ordinary use the
// change must not break: import a real recipe, keep it, open it from the list and start cooking it,
// which on a headless browser also sends the refused wake lock that is now marked as a test's.
import type { Steps } from '../../card-run.ts';

export default (async ({ page, base, keep, see, say }) => {
  await keep('https://www.recipetineats.com/chicken-fajitas/');
  const title = (await page.getByTestId('recipe-title').innerText()).trim();
  const kept = new URL(page.url()).pathname;
  const shown = (locator: ReturnType<typeof page.locator>) => locator.first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
  const link = page.locator(`a[href="${kept}"]`);
  try {
    await see(`A real recipe is read by the real AI and kept: ${title}`, /fajita/i.test(title));

    await page.goto(`${base}/recipes`);
    const listed = await shown(link);
    if (listed) await link.first().click();
    // The recipe page itself: the list can carry an ingredient's word too.
    const opened = listed && await shown(page.getByTestId('recipe-title')) && new URL(page.url()).pathname === kept;
    await see('The kept recipe opens from the list, with its ingredients', opened && await shown(page.getByTestId('recipe-ingredients').filter({ hasText: /tortilla/i })));

    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    await see('Cook mode opens on the first step', await shown(page.getByRole('group', { name: 'Cook mode' })));
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(`${base}${kept}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    await shown(page.locator('a[href^="/recipes/"]:not([href="/recipes/new"]):not([href="/recipes/import"])'));
    say(`  cleaned up: ${await link.count() ? 'THE KEPT RECIPE IS STILL LISTED' : 'the kept recipe is deleted'}`);
  }
}) satisfies Steps;
