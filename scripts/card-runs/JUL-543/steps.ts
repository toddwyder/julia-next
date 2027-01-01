// An invented recipe, pasted as text, in which one step both boils a pot of water and mixes in the
// 4 tablespoons of water from the list. Cook mode must show no amount at the pot, and the amount
// where the water is added.
//
// A public recipe with separate steps did not show the fault: the reading gave its water to the step
// that adds it.
import type { Steps } from '../../card-run.ts';

const RECIPE = `Honey Soy Eggs
Serves 4

Ingredients
6 eggs
4 tbsp water
3 tbsp soy sauce
1 tbsp honey

Method
1. Bring a pot of water to a boil, cook the eggs in it for 7 minutes, then cool and peel them and leave them for an hour in a bowl where you have stirred together the soy sauce, honey and water.`;

export default (async ({ page, keep, see, say }) => {
  await keep(RECIPE);
  const kept = new URL(page.url()).pathname;
  try {
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    await page.getByRole('group', { name: 'Cook mode' }).waitFor();
    const words = (await page.locator('[aria-current="step"] p').first().innerText()).replace(/\s+/g, ' ');
    say(`  the step: ${words}`);
    await see(1, /\bpot of water to a boil\b/i.test(words), 'The words that boil the pot of water', words);
    await see(2, /honey and 4 (?:tablespoons|tbsp) water\b/i.test(words), 'The words that stir the measured water into the sauce', words);
  } finally {
    // The test household is shared, so what this run kept goes again.
    await page.goto(new URL(kept, page.url()).href);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
    say('  cleaned up: the kept recipe is deleted');
  }
}) satisfies Steps;
