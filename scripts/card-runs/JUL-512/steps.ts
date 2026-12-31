// Eggs and yolks are whole when the servings change, the same number on the recipe page, in cook
// mode, on the Add-to-list checklist and on the shopping list, at half, the recipe's own size and
// double. The cookies also give second amounts inside their own lines, "170g/12 Tbsp" and
// "+ 1 egg yolk", which change too. Real recipes: an omelette of 3 eggs, cookies of 1 egg and a
// crème brûlée of 5 egg yolks. Double is also read at phone size.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';
import { sameName } from '../../../lib/shopping/list.ts';

const SIZES = ['Original', 'Half', 'Double'] as const;
const RECIPES = [
  { link: 'https://www.bbcgoodfood.com/recipes/ultimate-french-omelette', title: 'omelette', what: /(?<![a-z])eggs?(?![a-z])/i, want: { Original: '3', Half: '2', Double: '6' } },
  { link: 'https://sallysbakingaddiction.com/chewy-chocolate-chip-cookies/', title: 'Chocolate Chip Cookies', what: /(?<![a-z])eggs?(?![a-z])/i, want: { Original: '1', Half: '1', Double: '2' } },
  { link: 'https://sallysbakingaddiction.com/creme-brulee/', title: 'brulee', what: /(?<![a-z])yolks?(?![a-z])/i, want: { Original: '5', Half: '3', Double: '10' } },
];

const VIEWS = [...SIZES.map(size => ({ size, phone: false })), { size: 'Double' as const, phone: true }];
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Takes this recipe's items, and no others, off the list the run sees. The test household's list is
 * shared and never emptied, so this answers what other recipes left on it: the list's line adds
 * those of the same name to this recipe's.
 */
async function clearList(page: Page, base: string, title: string) {
  if (base !== LIVE) {
    await page.evaluate(() => window.localStorage.removeItem('julia.practice-shopping.v1'));
    return [];
  }
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testShopping?pageSize=300`, { token: idToken });
  const others: { name: string; amount: number }[] = [];
  for (const item of answer.documents ?? []) {
    if (plain(item.fields.recipe?.stringValue ?? '').includes(plain(title))) await call(`https://firestore.googleapis.com/v1/${item.name}`, { method: 'DELETE', token: idToken });
    else if (!item.fields.done?.booleanValue) others.push({ name: item.fields.name?.stringValue ?? '', amount: Number(item.fields.amount?.stringValue) || 0 });
  }
  return others;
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
    for (const { size, phone } of VIEWS) {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1000, height: 900 });
      const label = `${title}, ${size.toLowerCase()}${phone ? ', phone size' : ''}:`;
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

      const left = await clearList(page, base, title);
      await open(size);
      await page.getByRole('button', { name: 'Add to shopping list' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
      const item = dialog.locator('li', { hasText: what }).first();
      await item.waitFor();
      await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
      say(`  ${label} checklist: ${flat(await item.innerText())}`);
      await see(`${label} the checklist says ${number}`, says(await item.locator('strong').first().innerText()));
      // The list's line for this ingredient, and what other recipes put on that same line.
      const name = sameName(flat(await item.innerText()).replace(/\s*[\d¼½¾⅓⅔⅛].*$/, ''));
      const others = left.filter(other => sameName(other.name) === name).reduce((sum, other) => sum + other.amount, 0);
      const tick = item.locator('input[type="checkbox"]');
      if (!await tick.isChecked()) await tick.check();
      await dialog.getByRole('button', { name: /^Add \d+ items?$/ }).click();
      await page.getByRole('link', { name: 'See the shopping list' }).waitFor();
      await page.waitForTimeout(2000);
      await page.goto(`${base}/shopping`);
      await page.getByRole('heading', { name: 'Shopping List' }).waitFor();
      await page.waitForTimeout(3000);
      const listedLine = page.locator('main li:visible', { hasText: new RegExp(`^\\s*${name}s?(?![a-z ])`, 'i') }).first();
      await listedLine.waitFor();
      await listedLine.scrollIntoViewIfNeeded();
      say(`  ${label} shopping list: ${flat(await listedLine.innerText())}`);
      const total = String(Number(number) + others);
      const beside = others ? `, ${total} with the ${others} already there from other recipes` : '';
      await see(`${label} the shopping list says ${number}${beside}`, new RegExp(`(^|\\s)${total}(\\s|$)`).test(flat(await listedLine.innerText()).replace(/From \d+ recipes?/, '')));
    }
    await clearList(page, base, title);
  }
}) satisfies Steps;
