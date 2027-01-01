// Cook mode put an amount on the thing a step was making. In a salad's "Make the tahini sauce: ...
// combine the tahini" it made "Make ¼ cup tahini sauce"; in "Meanwhile, for the pickled beetroot,
// ... add the raw sliced beetroot" it made "pickled beetroot 1". The amount belongs where the ingredient goes in, as written,
// doubled and in Metric. Two AI reads; both recipes are deleted again.
import type { Steps } from '../../card-run.ts';

const SALAD = 'https://www.loveandlemons.com/roasted-delicata-squash-kale-salad/';
const SALMON = 'https://www.greatbritishchefs.com/recipes/treacle-cured-salmon-recipe';
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

type Case = {
  url: string;
  /** Says which step is the one looked at. */
  step: RegExp[];
  /** The words that name what is made, with no amount on them. */
  made: [claim: string, words: RegExp];
  goesIn: string;
  listed: [claim: string, words: RegExp];
  /** What stands where the ingredient goes in, as written, doubled, and doubled in Metric. */
  amounts: [RegExp, RegExp, RegExp];
};

const CASES: Case[] = [
  {
    url: SALAD,
    step: [/tahini sauce/i, /\bcombine\b/i],
    made: ['no amount stands on the sauce, "Make the tahini sauce"', /\bmake the tahini sauce\b/i],
    goesIn: 'the amount stands where the tahini is combined',
    listed: ['the tahini and its amount are listed under the step', /[\d¼½¾⅓] ?[a-z]* tahini\b/i],
    amounts: [/\bcombine (the )?(¼|1\/4) cup tahini\b/i, /\bcombine (the )?(½|1\/2) cup tahini\b/i,
      /\bcombine (the )?[\d½¼¾⅓][\d ½¼¾⅓/.,]*(g|ml)\b\)? tahini\b/i],
  },
  {
    url: SALMON,
    step: [/pickled beetroot/i, /\bbowl\b/i],
    made: ['no amount stands on the pickled beetroot, "for the pickled beetroot"', /\bfor the pickled beetroot,/i],
    goesIn: 'the amount stands where the sliced beetroot is added',
    listed: ['the beetroot and its amount are listed under the step', /\b\d beetroots?\b/i],
    amounts: [/\badd (the )?1 raw sliced beetroots?\b/i, /\badd (the )?2 raw sliced beetroots?\b/i, /\badd (the )?2 raw sliced beetroots?\b/i],
  },
];

export default (async ({ page, keep, see, say }) => {
  const group = (name: string) => page.getByRole('group', { name });
  const step = page.locator('section[aria-current="step"]');

  /** The words of the step looked at, as cook mode shows them. */
  const shown = async (wanted: RegExp[]) => {
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    for (;;) {
      const words = flat(await step.locator('p').first().innerText());
      if (wanted.every(one => one.test(words))) {
        say(`  ${words}`);
        return words;
      }
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (await next.isDisabled()) return '';
      await next.click();
    }
  };
  const claim = async (view: string, one: Case, amount: RegExp) => {
    const words = await shown(one.step);
    await see(`${view}: ${one.made[0]}`, one.made[1].test(words));
    await see(`${view}: ${one.goesIn}`, amount.test(words));
    const listed = words ? flat(await step.getByTestId('step-ingredients').innerText()) : '';
    await see(`${view}: ${one.listed[0]}`, one.listed[1].test(listed));
    await page.getByRole('button', { name: 'Exit cooking' }).click();
  };

  for (const one of CASES) {
    await keep(one.url);
    const recipe = page.url();
    try {
      await claim('As written', one, one.amounts[0]);
      await group('Servings').getByRole('button', { name: 'Double' }).click();
      await claim('Doubled', one, one.amounts[1]);
      await group('Units').getByRole('button', { name: 'Metric' }).click();
      await claim('Doubled, Metric', one, one.amounts[2]);
    } finally {
      await page.goto(recipe);
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('button', { name: 'Delete recipe' }).click();
      await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
    }
  }
}) satisfies Steps;
