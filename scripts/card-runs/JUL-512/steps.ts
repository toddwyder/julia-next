// Eggs and yolks are whole when the servings change, the same number on the recipe page, in cook
// mode, on the Add-to-list checklist and on the shopping list, at half, the recipe's own size and
// double. The cookies also give second amounts inside their own lines, "170g/12 Tbsp" and
// "+ 1 egg yolk", which change too. Real recipes: an omelette of 3 eggs, cookies of 1 egg and a
// crème brûlée of 5 egg yolks.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

const SIZES = ['Original', 'Half', 'Double'] as const;
const RECIPES = [
  { link: 'https://www.bbcgoodfood.com/recipes/ultimate-french-omelette', title: 'omelette', what: /\beggs?\b/i, want: { Original: '3', Half: '2', Double: '6' } },
  { link: 'https://sallysbakingaddiction.com/chewy-chocolate-chip-cookies/', title: 'Chocolate Chip Cookies', what: /\beggs?\b/i, want: { Original: '1', Half: '1', Double: '2' } },
  { link: 'https://sallysbakingaddiction.com/creme-brulee/', title: 'Br', what: /\byolks?\b/i, want: { Original: '5', Half: '3', Double: '10' } },
];

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Takes this recipe's items, and no others, off the list the run sees. */
async function clearList(page: Page, base: string, title: string) {
  if (base !== LIVE) return page.evaluate(() => window.localStorage.removeItem('julia.practice-shopping.v1'));
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testShopping?pageSize=300`, { token: idToken });
  for (const item of answer.documents ?? []) {
    if (item.fields.recipe?.stringValue.includes(title)) await call(`https://firestore.googleapis.com/v1/${item.name}`, { method: 'DELETE', token: idToken });
  }
}

export default (async ({ page, base, keep, see, say }) => {
  const group = (name: string) => page.getByRole('group', { name });
  for (const { link, title, what, want } of RECIPES) {
    await keep(link);
    const recipe = page.url();
    const open = async (size: string) => {
      await page.goto(recipe);
      await page.getByTestId('recipe-title').waitFor();
      await group('Units').getByRole('button', { name: 'As written' }).click();
      if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
    };
    for (const size of SIZES) {
      const label = `${title}, ${size.toLowerCase()}:`;
      const number = want[size];
      // The number, on its own, before or after the egg.
      const says = (text: string) => new RegExp(`(^|\\s)${number}(\\s|$)`).test(flat(text));

      await open(size);
      const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first();
      await row.waitFor();
      const onPage = flat(await row.innerText());
      say(`  ${label} recipe page: ${onPage}`);
      await see(`${label} the recipe page says ${number}`, onPage.startsWith(`${number} `));
      if (title === 'Chocolate Chip Cookies' && size === 'Double') {
        const butter = flat(await page.getByTestId('recipe-ingredients').first().locator('li', { hasText: 'unsalted butter' }).first().innerText());
        say(`  ${label} recipe page butter: ${butter}`);
        await see(`${label} the recipe page's second butter amounts and added yolks double`, /340 ?g/.test(butter) && /(24 Tbsp|1½ cups).*(24 Tbsp|1½ cups)|340 ?g ?\/ ?(24 Tbsp|1½ cups)/i.test(butter) && /2 egg yolks/.test(onPage));
      }

      await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
      const current = page.locator('[aria-current="step"]').first();
      await current.waitFor();
      const previous = page.getByRole('button', { name: 'Previous', exact: true });
      // Cook mode opens where it was left.
      while (!await previous.isDisabled()) await previous.click();
      const next = page.getByRole('button', { name: 'Next', exact: true });
      // The rows under the steps that use the eggs, then cook mode's own list of the whole.
      const used: string[] = [];
      for (;;) {
        used.push(...await current.locator('[data-testid="step-ingredients"] li', { hasText: what }).allInnerTexts());
        if (await next.isDisabled()) break;
        await next.click();
      }
      await page.locator('main details').first().evaluate(details => { (details as HTMLDetailsElement).open = true; });
      const listed = size === 'Original' ? [] : await page.locator('main details').first().locator('li', { hasText: what }).allInnerTexts();
      say(`  ${label} cook mode steps: ${used.map(flat).join(' | ')}; list: ${listed.map(flat).join(' | ')}`);
      const inList = size === 'Original' || listed.length > 0 && says(listed[0]);
      await see(`${label} cook mode says ${number} under its step and in its ingredient list`, used.length > 0 && says(used[0]) && inList);
      if (title === 'Chocolate Chip Cookies' && size === 'Double') {
        const all = flat(await page.locator('main details').first().innerText());
        await see(`${label} cook mode's second butter amounts and added yolks double`, /340 ?g/.test(all) && /2 egg yolks/.test(all));
      }
      await page.getByRole('button', { name: 'Exit cooking' }).click();

      await clearList(page, base, title);
      await open(size);
      await page.getByRole('button', { name: 'Add to shopping list' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
      const item = dialog.locator('li', { hasText: what }).first();
      await item.waitFor();
      await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
      say(`  ${label} checklist: ${flat(await item.innerText())}`);
      await see(`${label} the checklist says ${number}`, says(await item.locator('strong').first().innerText()));
      const tick = item.locator('input[type="checkbox"]');
      if (!await tick.isChecked()) await tick.check();
      await dialog.getByRole('button', { name: /^Add \d+ items?$/ }).click();
      await page.getByRole('link', { name: 'See the shopping list' }).waitFor();
      await page.waitForTimeout(2000);
      await page.goto(`${base}/shopping`);
      await page.getByRole('heading', { name: 'Shopping List' }).waitFor();
      await page.waitForTimeout(3000);
      const listedLine = page.locator('main li:visible', { hasText: what }).first();
      await listedLine.waitFor();
      await listedLine.scrollIntoViewIfNeeded();
      say(`  ${label} shopping list: ${flat(await listedLine.innerText())}`);
      await see(`${label} the shopping list says ${number}`, says(await listedLine.innerText()));
    }
    await clearList(page, base, title);
  }
}) satisfies Steps;
