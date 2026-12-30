// Todd's real case: Millionaire's Sandwich Cookies, imported from its link. The flour is read on the
// recipe page, in cook mode, on the Add-to-list checklist and on the shopping list, in every unit at
// original, half and double. In Metric the checklist and the list say cups and spoons in ml, not the
// recipe's grams (estimates on the list were left as a suggestion), so there only the eighth is
// claimed, and what they say is printed. It ends leaving one "As written" add on the list, which a later run reads.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

const LINK = 'https://sallysbakingaddiction.com/millionaires-sandwich-cookies/';
const WANT = {
  Metric: { Original: '266 g', Half: '133 g', Double: '532 g' },
  'As written': { Original: '2 cups + 2 tablespoons', Half: '1 cup + 1 tablespoon', Double: '4¼ cups' },
  Imperial: { Original: '2 cups + 2 tablespoons', Half: '1 cup + 1 tablespoon', Double: '4¼ cups' },
} as const;
const EIGHTH = /[⅛⅜⅝⅞] cups?\b|\d\/8 cups?\b/i;

const said = (text: string) => text.replace(/\s*\n\s*/g, ' | ');
const flour = (text: string, want: string) => said(text).toLowerCase().includes(want.toLowerCase()) && !EIGHTH.test(text);

/** Takes this recipe's items, and no others, off the list the run sees. */
async function clearList(page: Page, base: string) {
  if (base !== LIVE) return page.evaluate(() => window.localStorage.removeItem('julia.practice-shopping.v1'));
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testShopping?pageSize=300`, { token: idToken });
  for (const item of answer.documents ?? []) {
    if (item.fields.recipe?.stringValue.includes('Sandwich Cookies')) await call(`https://firestore.googleapis.com/v1/${item.name}`, { method: 'DELETE', token: idToken });
  }
}

export default (async ({ page, base, keep, see, say }) => {
  const listed = page.locator('main li:visible', { hasText: 'all-purpose flour' }).first();
  const openList = async () => {
    await page.goto(`${base}/shopping`);
    await page.getByRole('heading', { name: 'Shopping List' }).waitFor();
    await page.waitForTimeout(3000);
  };
  const addToList = async () => {
    await page.getByRole('button', { name: 'Add to shopping list' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
    const row = dialog.locator('li', { hasText: 'all-purpose flour' }).first();
    await row.waitFor();
    await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
    return { dialog, row };
  };
  const confirm = async (dialog: ReturnType<Page['getByRole']>) => {
    await dialog.getByRole('button', { name: /^Add \d+ items?$/ }).click();
    await page.getByRole('link', { name: 'See the shopping list' }).waitFor();
    await page.waitForTimeout(2000);
  };

  await openList();
  if (await listed.count()) await see('What an earlier add left on the list reads with no eighth of a cup', !EIGHTH.test(await listed.innerText()));
  await clearList(page, base);

  await keep(LINK);
  const recipe = page.url();
  const group = (name: string) => page.getByRole('group', { name });
  const open = async (units: string, size: string) => {
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await group('Units').getByRole('button', { name: units }).click();
    if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
  };

  for (const [units, sizes] of Object.entries(WANT)) {
    for (const [size, want] of Object.entries(sizes)) {
      const label = `${units}, ${size.toLowerCase()}:`;
      await open(units, size);
      const list = page.getByTestId('recipe-ingredients').first();
      await list.waitFor();
      await see(`${label} the recipe page says the flour as ${want}`, flour(await list.innerText(), want));

      await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
      const current = page.locator('[aria-current="step"]').first();
      await current.waitFor();
      const previous = page.getByRole('button', { name: 'Previous', exact: true });
      // Cook mode opens where it was left.
      while (!await previous.isDisabled()) await previous.click();
      const next = page.getByRole('button', { name: 'Next', exact: true });
      await page.locator('main details').first().evaluate(details => { (details as HTMLDetailsElement).open = true; });
      const inList = flour(await page.locator('main details').first().innerText(), want);
      // The step that mixes the flour in.
      let found = false;
      for (;;) {
        const step = await current.innerText();
        if (step.toLowerCase().includes(want.toLowerCase()) && /flour/i.test(step)) { found = true; break; }
        if (await next.isDisabled()) break;
        await next.click();
      }
      if (found) say(`  ${label} cook step: ${said(await current.innerText()).slice(0, 300)}`);
      await see(`${label} cook mode says the flour as ${want}, in its step and its ingredient list`, found && inList);
      await page.getByRole('button', { name: 'Exit cooking' }).click();

      await clearList(page, base);
      await open(units, size);
      const { dialog, row } = await addToList();
      const onList = units === 'Metric' ? null : want;
      const claim = onList ? `says the flour as ${onList}` : 'shows no eighth of a cup';
      const good = (text: string) => (onList ? flour(text, onList) : !EIGHTH.test(text));
      say(`  ${label} checklist flour: ${said(await row.innerText())}`);
      await see(`${label} the checklist ${claim}`, good(await row.innerText()) && !EIGHTH.test(await dialog.innerText()));
      const tick = row.locator('input[type="checkbox"]');
      if (!await tick.isChecked()) await tick.check();
      await confirm(dialog);
      await openList();
      await listed.waitFor();
      await listed.scrollIntoViewIfNeeded();
      say(`  ${label} shopping list flour: ${said(await listed.innerText())}`);
      await see(`${label} the shopping list ${claim}`, good(await listed.innerText()));
    }
  }

  await clearList(page, base);
  await open('As written', 'Original');
  await confirm((await addToList()).dialog);
}) satisfies Steps;
