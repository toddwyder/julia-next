// A public recipe whose line shares its lemons out: "2 lemons (1 juiced and 1 cut into wedges for
// serving)". Doubled, both counts must double, on the recipe page and in the cook mode step.
import type { Steps } from '../../card-run.ts';

export default (async ({ page, keep, see, say }) => {
  await keep('https://nest-wellness.com/recipes/lemon-turmeric-feta-meatball-soup-low-carb-and-blood-sugar-friendly/');
  const kept = new URL(page.url()).pathname;
  const control = page.getByRole('group', { name: 'Servings' });
  const lemonRow = async () => (await page.getByTestId('recipe-ingredients').first().locator('li').filter({ hasText: /lemon/i }).first().innerText()).replace(/\s+/g, ' ');
  try {
    const own = await lemonRow();
    say(`  as kept: ${own}`);
    await see('At the recipe’s own servings the line says 1 juiced and 1 cut into wedges', /1 juiced/.test(own) && /1 cut/.test(own));

    await control.getByRole('button', { name: 'Double' }).click();
    const doubled = await lemonRow();
    say(`  doubled: ${doubled}`);
    await see('Doubled, the recipe page says 2 juiced and 2 cut into wedges', /2 juiced/.test(doubled) && /2 cut/.test(doubled));

    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const cook = page.getByRole('group', { name: 'Cook mode' });
    await cook.waitFor();
    const uses = page.getByTestId('step-ingredients').locator('li').filter({ hasText: /juiced/i });
    const next = cook.getByRole('button', { name: 'Next', exact: true });
    while (!await uses.count() && await next.isEnabled()) await next.click();
    const step = await uses.count() ? (await uses.first().innerText()).replace(/\s+/g, ' ') : '';
    say(`  cook mode, doubled: ${step}`);
    await see('Doubled, the cook mode step that uses the lemons says 2 juiced and 2 cut into wedges', /2 juiced/.test(step) && /2 cut/.test(step));
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(new URL(kept, page.url()).href);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say('  cleaned up: the kept recipe is deleted');
  }
}) satisfies Steps;
