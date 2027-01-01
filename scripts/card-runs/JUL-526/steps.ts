// Ingredient lines read well at every size and in every view. The last look: a turkey the test
// household had saved, at one and a half times its servings, where half an onion said "1 onion"
// and, in Metric, the size of the turkey stayed in pounds. No AI reading is made and nothing on the
// live site is changed. A preview has an empty library, so the recipe is put in it as saved.
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';
import { recipeRecord } from '../../../lib/recipe-record.js';
import { PRACTICE_KEY } from '../../../lib/practice-library.js';

const TURKEY = '324e0184-2cc9-4f29-938f-1c7ede57045f';

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A Firestore REST value as the app holds it. */
const plain = (value: any): any => 'stringValue' in value ? value.stringValue
  : 'integerValue' in value ? Number(value.integerValue)
  : 'doubleValue' in value ? value.doubleValue
  : 'booleanValue' in value ? value.booleanValue
  : 'arrayValue' in value ? (value.arrayValue.values ?? []).map(plain)
  : 'mapValue' in value ? Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, inner]) => [key, plain(inner)]))
  : null;

/** Puts the test household's saved recipe in a preview's library, as they are. */
async function lend(page: Page, base: string) {
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testRecipes/${TURKEY}`, { token: idToken });
  const fields = plain({ mapValue: { fields: answer.fields } });
  const recipes = [recipeRecord(TURKEY, fields, fields.createdAt)];
  await page.goto(`${base}/recipes`);
  await page.evaluate(([key, library]) => window.localStorage.setItem(key, library), [PRACTICE_KEY, JSON.stringify({ version: 1, recipes })] as const);
}

export default (async ({ page, base, see, say }) => {
  if (base !== LIVE) await lend(page, base);
  const group = (name: string) => page.getByRole('group', { name });
  const row = async (what: RegExp) => {
    const text = flat(await page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first().innerText());
    say(`  ${text}`);
    return text;
  };
  await page.goto(`${base}/recipes/${TURKEY}`);
  await page.getByTestId('recipe-title').waitFor();
  for (let servings = 10; servings < 15; servings += 1) await group('Servings').getByRole('button', { name: 'More servings' }).click();

  const size: Record<string, RegExp> = {
    'As written': /14 to 16 pound/,
    Metric: /6,350 to 7,257 g\b/,
    Imperial: /14 to 16 pound/,
  };
  for (const [view, said] of Object.entries(size)) {
    await group('Units').getByRole('button', { name: view }).click();
    const onion = await row(/onion/i);
    await see(`15 servings, ${view}: half an onion says "¾ onion, sliced"`, /^¾ onion\W+sliced$/.test(onion));
    const turkey = await row(/turkey/i);
    await see(`15 servings, ${view}: "1½ young turkeys", each ${view === 'Metric' ? '6,350 to 7,257 g' : '14 to 16 pound'}`, /^1½ young turkeys\b/.test(turkey) && said.test(turkey));
  }
}) satisfies Steps;
