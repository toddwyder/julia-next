// JUL-508 reports failures that reached nobody. None of them is made here: this run is the ordinary
// use the change must not break. Import a real recipe, keep it, open it, and open Voice adding.
import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';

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
    await see('The kept recipe opens from the list, with its ingredients', listed && await shown(page.getByText(/tortilla/i)));

    await page.goto(`${base}/settings`);
    await page.getByRole('link', { name: 'Voice adding' }).click();
    // A preview has nobody signed in to Julia's household, and so has no sign-in file to offer.
    const offered = base === LIVE ? page.getByRole('button', { name: 'Download the sign-in file' }) : page.getByText('This works only on the real site.');
    await see('Settings opens Voice adding, as before', await shown(page.getByRole('heading', { name: 'Voice adding' })) && await shown(offered));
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
