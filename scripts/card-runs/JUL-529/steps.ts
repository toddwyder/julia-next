// A salad whose sauce step reads "Make the tahini sauce: ... combine the tahini, ...". Cook mode put
// the tahini's amount on the sauce, "Make ¼ cup tahini sauce". It belongs where the tahini goes in,
// as written, doubled and in Metric. One AI read; the recipe is deleted again.
import type { Steps } from '../../card-run.ts';

const SALAD = 'https://www.loveandlemons.com/roasted-delicata-squash-kale-salad/';
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export default (async ({ page, keep, see, say }) => {
  await keep(SALAD);
  const recipe = page.url();
  const group = (name: string) => page.getByRole('group', { name });
  const step = page.locator('section[aria-current="step"]');

  /** The words of the step that makes the sauce, as cook mode shows them. */
  const sauceStep = async () => {
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    for (;;) {
      const words = flat(await step.locator('p').first().innerText());
      if (/tahini sauce/i.test(words) && /\bcombine\b/i.test(words)) {
        say(`  ${words}`);
        return words;
      }
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (await next.isDisabled()) return '';
      await next.click();
    }
  };
  const claim = async (view: string, amount: RegExp) => {
    const words = await sauceStep();
    await see(`${view}: no amount stands on the sauce, "Make the tahini sauce"`, /\bmake the tahini sauce\b/i.test(words));
    await see(`${view}: the amount stands where the tahini is combined`, amount.test(words));
    const listed = words ? flat(await step.getByTestId('step-ingredients').innerText()) : '';
    await see(`${view}: the tahini and its amount are listed under the step`, /[\d¼½¾⅓] ?[a-z]* tahini\b/i.test(listed));
    await page.getByRole('button', { name: 'Exit cooking' }).click();
  };

  try {
    await claim('As written', /\bcombine (the )?(¼|1\/4) cup tahini\b/i);
    await group('Servings').getByRole('button', { name: 'Double' }).click();
    await claim('Doubled', /\bcombine (the )?(½|1\/2) cup tahini\b/i);
    await group('Units').getByRole('button', { name: 'Metric' }).click();
    await claim('Doubled, Metric', /\bcombine (the )?[\d½¼¾⅓][\d ½¼¾⅓/.,]*(g|ml)\b\)? tahini\b/i);
  } finally {
    await page.goto(recipe);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
  }
}) satisfies Steps;
