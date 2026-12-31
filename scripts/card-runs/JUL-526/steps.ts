// Ingredient lines read well at half and double. The second look, at three lines that real recipes
// showed, on two recipes the test household had saved: a range said twice beside "leaf", and a
// counted leaf that made a plural of the herb. No AI reading is made for those two, and nothing on
// the live site is changed. A preview has an empty library, so they are put in it as saved.
//
// Cook mode's folded list is read on the turkey. Two recipes are read by the real AI, a line of bags
// ("3 (12-oz) bags fresh cranberries") and a food counted in a note ("from about 2 limes"): on a
// preview, and on the live site only with JULIA_SHORTCAKE=1, and then they are deleted again.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';
import { recipeRecord } from '../../../lib/recipe-record.js';
import { PRACTICE_KEY } from '../../../lib/practice-library.js';

const OMELETTE = '2b6acb24-7ddf-4f82-ab3a-bfd67723e5c4';
const TURKEY = '324e0184-2cc9-4f29-938f-1c7ede57045f';
const SHORTCAKE = 'https://www.theperfectloaf.com/strawberry-shortcake-with-sourdough-discard-drop-biscuits/';
const CRANBERRIES = 'https://www.epicurious.com/recipes/food/views/cranberry-apple-and-walnut-conserve-236412';
const SIZES = ['Half', 'Original', 'Double'] as const;
type Size = typeof SIZES[number];

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A Firestore REST value as the app holds it. */
const plain = (value: any): any => 'stringValue' in value ? value.stringValue
  : 'integerValue' in value ? Number(value.integerValue)
  : 'doubleValue' in value ? value.doubleValue
  : 'booleanValue' in value ? value.booleanValue
  : 'arrayValue' in value ? (value.arrayValue.values ?? []).map(plain)
  : 'mapValue' in value ? Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, inner]) => [key, plain(inner)]))
  : null;

/** Puts the test household's two saved recipes in a preview's library, as they are. */
async function lend(page: Page, base: string) {
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const recipes = [];
  for (const id of [OMELETTE, TURKEY]) {
    const { answer } = await call(`${documents}/testRecipes/${id}`, { token: idToken });
    const fields = plain({ mapValue: { fields: answer.fields } });
    recipes.push(recipeRecord(id, fields, fields.createdAt));
  }
  await page.goto(`${base}/recipes`);
  await page.evaluate(([key, library]) => window.localStorage.setItem(key, library), [PRACTICE_KEY, JSON.stringify({ version: 1, recipes })] as const);
}

export default (async ({ page, base, see, say, keep }) => {
  if (base !== LIVE) await lend(page, base);
  const group = (name: string) => page.getByRole('group', { name });
  let failed = false;
  const claim = async (line: string, ok: boolean) => {
    failed ||= !ok;
    await see(line, ok);
  };
  const open = async (recipe: string, size: Size) => {
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await group('Units').getByRole('button', { name: 'As written' }).click();
    if (size !== 'Original') await group('Servings').getByRole('button', { name: size }).click();
  };
  const row = async (what: RegExp) => {
    const text = flat(await page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first().innerText());
    say(`  ${text}`);
    return text;
  };

  const tarragon: Record<Size, string> = { Half: '1-1½', Original: '2-3', Double: '4-6' };
  const sage: Record<Size, number> = { Half: 3, Original: 6, Double: 12 };
  for (const size of SIZES) {
    await open(`${base}/recipes/${OMELETTE}`, size);
    await claim(`${size}: the omelette says "${tarragon[size]} tarragon leaves, chopped"`,
      new RegExp(`^${tarragon[size]} tarragon leaves\\W+chopped$`).test(await row(/tarragon/i)));
    await open(`${base}/recipes/${TURKEY}`, size);
    await claim(`${size}: the turkey says "${sage[size]} sage leaves"`, new RegExp(`^${sage[size]} sage leaves$`).test(await row(/sage/i)));
  }

  await open(`${base}/recipes/${TURKEY}`, 'Double');
  await page.getByRole('button', { name: 'Start cooking' }).first().click();
  await page.getByText('Ingredients, scaled').click();
  await claim('Double: cook mode\'s "Ingredients, scaled" says "12 sage leaves", amount first', /^12 sage leaves$/.test(await row(/sage/i)));
  await page.getByRole('button', { name: 'Exit cooking' }).first().click();

  // The checklist is only read, so nothing goes on anybody's list.
  await open(`${base}/recipes/${TURKEY}`, 'Double');
  await page.getByRole('button', { name: 'Add to shopping list' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
  await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
  const item = dialog.locator('li', { hasText: /sage/i }).first();
  await item.waitFor();
  const listed = flat(await item.innerText());
  say(`  Double, checklist: ${listed}`);
  await claim('Double: the checklist says 12 leaves of sage, not "sages"', /12 leaves/.test(listed) && !/sages/i.test(listed));

  // A reading is one of a few: on a preview none is spent on a run that has already failed. On the live
  // site the bags are read all the same, as the run before the change has to show their fault.
  if (base === LIVE ? !process.env.JULIA_SHORTCAKE : failed) return;
  const fresh = async (link: string, look: (recipe: string) => Promise<void>) => {
    let recipe = '';
    try {
      // A preview's library has a demonstration recipe of the same name, so Julia asks first.
      await keep(link).catch(async error => {
        const too = page.getByRole('button', { name: 'Keep this one too' });
        if (!await too.count()) throw error;
        await too.click();
        await page.waitForURL(/\/recipes\/(?!import)[^/]+$/, { timeout: 30_000 });
        await page.getByTestId('recipe-title').waitFor();
      });
      recipe = page.url();
      await look(recipe);
    } finally {
      if (base === LIVE && /\/recipes\/(?!import)[^/]+$/.test(recipe)) {
        await page.goto(recipe);
        await page.getByTestId('recipe-title').waitFor();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await page.getByRole('button', { name: 'Delete recipe' }).click();
        await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
      }
    }
  };
  await fresh(CRANBERRIES, async recipe => {
    await open(recipe, 'Double');
    const bags = await row(/cranberries/i);
    await claim('Double: the cranberries say "6 bags", each still 12 ounces', /^6 bags .*cranberries.*\b12-(oz|ounce)\b/.test(bags) && !/\b24-(oz|ounce)/.test(bags));
  });
  if (failed) return;
  await fresh(SHORTCAKE, async recipe => {
    for (const size of ['Half', 'Double'] as const) {
      await open(recipe, size);
      const salt = await row(/kosher salt/i);
      if (size === 'Double') await claim('Double: the salt says "1 teaspoon Diamond Crystal or ½ teaspoon Morton"', /1 teaspoon Diamond Crystal or ½ teaspoon Morton/.test(salt));
      else await claim('Half: the salt line, as it reads', /salt/i.test(salt));
      const limes = size === 'Half' ? /about ½ lime(?!s)/ : /about 2 limes/;
      for (const what of ['juice', 'zest']) {
        await claim(`${size}: the lime ${what} says "${size === 'Half' ? 'about ½ lime' : 'about 2 limes'}"`, limes.test(await row(new RegExp(`lime ${what}`, 'i'))));
      }
    }
  });
}) satisfies Steps;
