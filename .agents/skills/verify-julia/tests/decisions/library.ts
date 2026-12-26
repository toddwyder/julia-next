import { expect } from 'e2e';

import { TODD, readingSettled, resetHousehold, signIn, storedRecipes } from '../household/household';

// Each decision is driven signed in against the emulators, and again on the demonstration
// library a preview serves (JULIA_VERIFY_DEMO=1). Only these helpers know which one is up.
const demo = process.env.JULIA_VERIFY_DEMO === '1';
export const BOX = 'Paste a link, or the recipe’s text';
export const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;

/** Empties the household. The demonstration library starts empty in each test's own browser. */
export async function emptyLibrary() {
  if (!demo) await resetHousehold();
}

export async function enter(browser) {
  if (!demo) await signIn(browser, TODD);
}

/** How many recipes the person has kept, read from where this library stores them. */
export async function keptCount(browser) {
  if (!demo) return (await storedRecipes()).length;
  return browser.evaluate(() => JSON.parse(localStorage.getItem('julia.practice-library.v1') ?? '{"recipes":[]}').recipes.length);
}

export const pasted = ({ title, ingredients, steps }) => `${title}\nIngredients\n${ingredients}\nMethod\n${steps}`;

/** Pastes a recipe into Import and opens the review screen. */
export async function review(app, screen, recipe) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(pasted(recipe));
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue(recipe.ingredients);
}

export async function keep(browser, screen) {
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
}

export async function keepAndCook(browser, screen) {
  await keep(browser, screen);
  await browser.reload();
  await screen.getByRole('button', { name: 'Start cooking' }).click();
}

/** Each step as the cook sees it: its sentence, then what is listed under it. */
export async function cookedSteps(browser, screen, count) {
  const seen = [];
  for (let step = 1; step <= count; step++) {
    if (step > 1) await screen.getByRole('button', { name: 'Next' }).click();
    await expect(browser.locator(`section[aria-label="Step ${step}"]`)).toBeVisible();
    seen.push(await browser.evaluate(() => ({
      says: document.querySelector('section[aria-current="step"] > p').textContent,
      uses: [...document.querySelectorAll('[data-testid="step-ingredients"] li')].map(row => row.textContent),
    })));
  }
  return seen;
}

/** Each picture's address, once it has loaded: a missing file would read as ''. */
export const pictures = (browser, within) => browser.evaluate(async query => Promise.all(
  [...document.querySelectorAll(`${query} img`)].map(async image => {
    await image.decode().catch(() => {});
    return image.naturalWidth ? image.getAttribute('src') : '';
  }),
), within);
