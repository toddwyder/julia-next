// The recipe page says a word amount first wherever the reading noted it. BBC Good Food's tomato
// soup writes "a good pinch of sugar", which read back with the sugar first and the amount after
// it. Read on the recipe page in every unit at the recipe's own servings and doubled, and at phone
// size. Its "1 medium onion" is also read in cook mode at half, its own size and double.
import type { Steps } from '../../card-run.ts';

const LINK = 'https://www.bbcgoodfood.com/recipes/tomato-soup';
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export default (async ({ page, keep, see, say }) => {
  const group = (name: string) => page.getByRole('group', { name });
  await keep(LINK);
  const recipe = page.url();
  const open = async (units: string, size: string, phone = false) => {
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1000, height: 900 });
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await group('Units').getByRole('button', { name: units }).click();
    if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
  };

  const views = ['As written', 'Metric', 'Imperial'].flatMap(units => ['Original', 'Double'].map(size => ({ units, size, phone: false })));
  for (const { units, size, phone } of [...views, { units: 'As written', size: 'Double', phone: true }]) {
    await open(units, size, phone);
    const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: /sugar/i }).first();
    await row.waitFor();
    const said = flat(await row.innerText());
    const view = `${units}, ${size.toLowerCase()}${phone ? ', phone size' : ''}`;
    say(`  ${view}: ${said}`);
    await see(`${view}: the sugar row reads its word amount first, as one phrase`, /^a good pinch of [a-z ]*sugar\b/i.test(said));
  }

  for (const [size, want] of [['Half', '½ onion'], ['Original', '1 onion'], ['Double', '2 onions']]) {
    await open('As written', size);
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const current = page.locator('[aria-current="step"]').first();
    await current.waitFor();
    const previous = page.getByRole('button', { name: 'Previous', exact: true });
    // Cook mode opens where it was left.
    while (!await previous.isDisabled()) await previous.click();
    const next = page.getByRole('button', { name: 'Next', exact: true });
    const rows = current.locator('[data-testid="step-ingredients"] li', { hasText: /onion/i });
    while (!await rows.count() && !await next.isDisabled()) await next.click();
    const said = await rows.count() ? flat(await rows.first().innerText()) : 'no step lists the onion';
    say(`  cook mode, ${size.toLowerCase()}: ${said}`);
    await see(`cook mode, ${size.toLowerCase()}: the step that uses the onion says ${want}, amount first`, said.startsWith(`${want},`) || said === want);
    await page.getByRole('button', { name: 'Exit cooking' }).click();
  }
}) satisfies Steps;
