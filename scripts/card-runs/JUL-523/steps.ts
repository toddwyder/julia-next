// A second amount in an ingredient line follows the servings, on the recipe page and on the
// shopping list, at half, the recipe's own size and double. The size of a can stays. The recipe
// is made up, with lines of the shapes the card is about, and the real AI reads it.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

const TITLE = 'Card 523 second amounts bake';
const RECIPE = `${TITLE}

Serves 4

Ingredients
½cup/110 grams soft brown sugar
1/2 cup (8 Tbsp; 113g) salted butter
1 cup 180 ml plain yogurt
2 lb 2 oz/1kg aubergines (about 4)
1 (14-ounce) can white beans

Method
Heat the oven. Mix everything together and bake for 30 minutes.`;

/** For each line: what it is found by, and what it must and must not say at each size. */
const LINES = [
  { what: /brown sugar/i, say: 'brown sugar', Original: [/110/], Half: [/55/], Double: [/220/], gone: /110/ },
  { what: /butter/i, say: 'butter', Original: [/113/], Half: [/56/], Double: [/226/], gone: /113/ },
  { what: /yogurt/i, say: 'yogurt', Original: [/180/], Half: [/90/], Double: [/360/], gone: /180/ },
  { what: /aubergine|eggplant/i, say: 'aubergines', Original: [/1 ?kg/, /about 4/], Half: [/(½|0\.5) ?kg/, /about 2/], Double: [/2 ?kg/, /about 8/], gone: /about 4/ },
  { what: /bean/i, say: 'can of beans keeps its size', Original: [/14/], Half: [/14/], Double: [/14/], gone: null },
] as const;
const SIZES = ['Original', 'Half', 'Double'] as const;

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

export default (async ({ page, base, keep, see, say }) => {
  await keep(RECIPE);
  const recipe = page.url();
  const group = (name: string) => page.getByRole('group', { name });
  const open = async (size: string) => {
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await group('Units').getByRole('button', { name: 'As written' }).click();
    if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
  };
  const onPage = (what: RegExp) => page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first();

  const doubled = new Map<string, string>();
  for (const size of SIZES) {
    await open(size);
    for (const line of LINES) {
      const row = onPage(line.what);
      await row.waitFor();
      const text = flat(await row.innerText());
      say(`  ${size}, ${line.say}: ${text}`);
      if (size === 'Double') doubled.set(line.say, text);
      const stale = size !== 'Original' && line.gone?.test(text);
      await see(`${size}: ${line.say}`, line[size].every(wanted => wanted.test(text)) && !stale);
    }
  }

  await clearList(page, base);
  await open('Double');
  await page.getByRole('button', { name: 'Add to shopping list' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
  await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
  // The checklist says the amount each row of the recipe page opens with.
  for (const line of LINES.slice(0, 4)) {
    const item = dialog.locator('li', { hasText: line.what }).first();
    await item.waitFor();
    const amount = flat(await item.locator('strong').first().innerText());
    say(`  Double, checklist, ${line.say}: ${flat(await item.innerText())}`);
    await see(`Double: the checklist says the recipe page's amount of ${line.say}`, amount !== '' && doubled.get(line.say)!.startsWith(amount));
  }
  await clearList(page, base);
}) satisfies Steps;
