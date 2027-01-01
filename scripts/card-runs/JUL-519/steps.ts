// JUL-519 changes which project each build is on and must leave the real Julia as it was, so this run
// has no fault to find: import a real recipe with the real AI, keep it, open it from the household
// list and delete it. The test account exists only on the household's project, so a build on any other
// one cannot get this far.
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
    // The list says "tortilla" too, and can still be on screen: wait for the recipe itself first.
    const opened = listed && await shown(page.getByTestId('recipe-title').filter({ hasText: title }))
      && new URL(page.url()).pathname === kept;
    await see('The kept recipe opens from the household list, with its ingredients', opened && await shown(page.getByText(/tortilla/i)));
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(`${base}${kept}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say(`  cleaned up: the kept recipe ${await link.count() ? 'IS STILL LISTED' : 'is deleted'}`);
  }
}) satisfies Steps;
