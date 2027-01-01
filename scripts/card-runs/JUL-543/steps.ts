// Two invented recipes, pasted as text, each with 4 tablespoons of water in its list. In the first,
// one step both boils a pot of water and mixes the water in. In the second, a step only boils the pot
// and a later step mixes the water in. Cook mode must show no amount at a pot, and the amount where
// the water is added.
//
// A public recipe with separate steps did not show the fault: the reading gave its water to the step
// that adds it.
import type { Steps } from '../../card-run.ts';

const INGREDIENTS = `Serves 4

Ingredients
6 eggs
4 tbsp water
3 tbsp soy sauce
1 tbsp honey

Method`;

const ONE_STEP = `Honey Soy Eggs
${INGREDIENTS}
1. Bring a pot of water to a boil, cook the eggs in it for 7 minutes, then cool and peel them and leave them for an hour in a bowl where you have stirred together the soy sauce, honey and water.`;

const BOIL_ONLY_STEP = `Overnight Glazed Eggs
${INGREDIENTS}
1. Bring a large pot of water to a boil.
2. Lower the eggs in, cook them for 7 minutes, then cool and peel them.
3. Whisk the water into the soy sauce and honey in a bowl and turn the eggs in it overnight.`;

export default (async ({ page, keep, see, say }) => {
  /** Keeps the recipe and gives the words of each of its steps in cook mode. */
  const cooked = async (recipe: string) => {
    await keep(recipe);
    const kept = new URL(page.url()).pathname;
    try {
      await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
      const cook = page.getByRole('group', { name: 'Cook mode' });
      await cook.waitFor();
      const words = async () => (await page.locator('[aria-current="step"] p').first().innerText()).replace(/\s+/g, ' ');
      const steps = [await words()];
      const next = cook.getByRole('button', { name: 'Next', exact: true });
      while (await next.isEnabled()) {
        await next.click();
        steps.push(await words());
      }
      for (const step of steps) say(`  step: ${step}`);
      return steps;
    } finally {
      // The test household is shared, so what this run kept goes again.
      await page.goto(new URL(kept, page.url()).href);
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('button', { name: 'Delete recipe' }).click();
      await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
      say('  cleaned up: the kept recipe is deleted');
    }
  };
  const [both] = await cooked(ONE_STEP);
  await see(1, /\bpot of water to a boil\b/i.test(both!), 'One step that boils the pot and mixes the water in: the words at the pot', both);
  await see(2, /honey and 4 (?:tablespoons|tbsp) water\b/i.test(both!), 'The same step: the words that stir the water into the sauce', both);

  const [boil, ...later] = await cooked(BOIL_ONLY_STEP);
  await see(1, /\bpot of water to a boil\b/i.test(boil!), 'A step that only boils the pot', boil);
  const whisk = later.find(step => /whisk/i.test(step)) ?? '';
  await see(2, /\b4 (?:tablespoons|tbsp) water into\b/i.test(whisk), 'The later step that whisks the water in', whisk);
}) satisfies Steps;
