// Ingredient lines read well at half and double, and a recipe that makes 2 cups says so. The recipe
// is made up, one line for each fault the card is about, and the real AI reads it once. It is
// deleted, with what it put on the shopping list, however the run ends.
import type { Page } from 'playwright';

import { awaitReview, keepReviewed, pasteAndRead, type Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

const TITLE = 'Card 526 lines read well';
const RECIPE = `${TITLE}

Ingredients
1/2 pineapple, cubed
1/8 teaspoon ground sumac
1 cup plus 1 tablespoon rye flour
1 bunch tarragon
1 jar pesto
8 fluid ounces plum juice
1 pinch saffron, generous pinch
2 chickens, 3 pound

Method
Mix everything together and simmer for 10 minutes.`;

type Size = 'Original' | 'Half' | 'Double';
/** For each line: what it is found by, and how its row must read at each size, written. */
const LINES: { what: RegExp; say: string; rows: Record<Size, RegExp> }[] = [
  { what: /pineapple/i, say: 'half a pineapple halves', rows: { Original: /^½ pineapple/, Half: /^¼ pineapple/, Double: /^1 pineapple/ } },
  { what: /sumac/i, say: 'half of ⅛ teaspoon is a pinch', rows: { Original: /^⅛ teaspoon/, Half: /^a pinch of/, Double: /^¼ teaspoon/ } },
  { what: /rye flour/i, say: 'a plus-amount is cups and spoons', rows: { Original: /^1 cup \+ 1 tablespoon/, Half: /^½ cup \+ ½ tablespoon/, Double: /^2 cups \+ 2 tablespoons/ } },
  { what: /tarragon/i, say: 'the bunch stands with the amount', rows: { Original: /^1 bunch tarragon/, Half: /^½ bunch tarragon/, Double: /^2 bunches tarragon/ } },
  { what: /pesto/i, say: 'the jar stands with the amount', rows: { Original: /^1 jar pesto/, Half: /^½ jar pesto/, Double: /^2 jars pesto/ } },
  { what: /plum/i, say: 'fluid ounces stay a volume', rows: { Original: /^8 fluid ounces/, Half: /^4 fluid ounces/, Double: /^16 fluid ounces/ } },
  { what: /saffron/i, say: 'the pinch is said once', rows: { Original: /^1 pinch(?!.*pinch)/, Half: /^½ pinch(?!.*pinch)/, Double: /^2 pinches(?!.*pinch)/ } },
  { what: /chicken/i, say: 'the size of one chicken stays', rows: { Original: /3 pound/, Half: /3 pound/, Double: /^4 chickens.*3 pound/ } },
];
const MADE: Record<Size, string> = { Original: 'Makes 2 cups', Half: 'Makes 1 cup', Double: 'Makes 4 cups' };
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Takes this recipe's items, and no others, off the list the run sees. */
async function clearList(page: Page, base: string) {
  if (base !== LIVE) return page.evaluate(() => window.localStorage.removeItem('julia.practice-shopping.v1'));
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testShopping?pageSize=300`, { token: idToken });
  for (const item of answer.documents ?? []) {
    if (item.fields.recipe?.stringValue.includes(TITLE)) await call(`https://firestore.googleapis.com/v1/${item.name}`, { method: 'DELETE', token: idToken });
  }
}

export default (async ({ page, base, see, say }) => {
  await pasteAndRead(page, base, RECIPE);
  await awaitReview(page);
  await page.getByLabel('Serves or makes').fill('2 cups');
  let recipe = '';
  const group = (name: string) => page.getByRole('group', { name });
  const open = async (size: Size, units: string) => {
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await group('Units').getByRole('button', { name: units }).click();
    if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
  };
  const row = async (what: RegExp) => flat(await page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first().innerText());
  const made = async () => flat(await group('Servings').getByRole('status').innerText());

  try {
    await keepReviewed(page);
    recipe = page.url();
    const doubled = new Map<RegExp, string>();
    for (const size of ['Original', 'Half', 'Double'] as const) {
      await open(size, 'As written');
      await see(`${size}: the recipe says "${MADE[size]}"`, await made() === MADE[size]);
      for (const line of LINES) {
        const text = await row(line.what);
        say(`  ${size}: ${text}`);
        if (size === 'Double') doubled.set(line.what, text);
        await see(`${size}: ${line.say}`, line.rows[size].test(text));
      }
      await open(size, 'Metric');
      await see(`${size}, Metric: the juice is in millilitres`, new RegExp(`^${{ Original: 237, Half: 118, Double: 473 }[size]} ml`).test(await row(/plum/i)));
    }

    await open('Original', 'As written');
    await group('Servings').getByRole('button', { name: 'More servings' }).click();
    await see('Plus says "Makes 3 cups"', await made() === 'Makes 3 cups');
    await group('Servings').getByRole('button', { name: 'Fewer servings' }).click();
    await see('Minus says "Makes 2 cups" again', await made() === 'Makes 2 cups');

    await open('Double', 'As written');
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    await see('Cook mode, doubled, says "makes 4 cups"', await page.getByText(/Amounts are scaled: makes 4 cups\./).isVisible());
    await page.getByRole('button', { name: 'Exit cooking' }).click();

    await clearList(page, base);
    await open('Double', 'As written');
    await page.getByRole('button', { name: 'Add to shopping list' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
    await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
    for (const what of [/tarragon/i, /pesto/i, /plum/i, /pineapple/i]) {
      const item = dialog.locator('li', { hasText: what }).first();
      await item.waitFor();
      const amount = flat(await item.locator('strong').first().innerText());
      say(`  Double, checklist: ${flat(await item.innerText())}`);
      await see(`Double: the checklist says the recipe page's amount of ${what.source}`, amount !== '' && doubled.get(LINES.find(line => line.what.source === what.source)!.what)!.startsWith(amount));
    }
  } finally {
    if (/\/recipes\/(?!import)[^/]+$/.test(recipe || page.url())) {
      await clearList(page, base);
      await page.goto(recipe || page.url());
      await page.getByTestId('recipe-title').waitFor();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('button', { name: 'Delete recipe' }).click();
      await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
    }
  }
}) satisfies Steps;
