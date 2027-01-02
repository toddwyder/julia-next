// A corrected amount is used everywhere (JUL-549): two invented recipes, each with one line in two
// measures that is read as 1 cup with the note "120 g", and corrected to 2 cups. One is corrected on
// the edit screen and one on the review screen. The browser answers the reading itself, so no AI is
// asked for it.
import { expect } from 'e2e';

export const CORRECTED = [
  { title: 'Invented Corrected Scones', name: 'invented flour' },
  { title: 'Invented Reviewed Scones', name: 'imaginary flour' },
] as const;
type Corrected = typeof CORRECTED[number];

export const lineOf = ({ name }: Corrected) => `1 cup (120 g) ${name}`;
const stepOf = ({ name }: Corrected) => `Sift the ${name}.`;
export const pastedText = (recipe: Corrected) => `${recipe.title}\nIngredients\n${lineOf(recipe)}\nMethod\n${stepOf(recipe)}`;

export const readingOf = ({ name }: Corrected) => ({
  reading: {
    version: 1,
    ingredients: [{ id: 'flour', line: 0, quantity: 1, unit: 'cup', name, notes: '120 g' }],
    steps: [{ line: 0, uses: [{ ingredientId: 'flour', share: 1 }] }],
  },
});

// What 2 cups and 4 cups may be said as. Metric has a weight by the ingredient, or the cups in millilitres.
const VIEWS = [
  ['As written', 'Original', /2 cups/],
  ['Imperial', 'Original', /2 cups/],
  ['Metric', 'Original', /about 250 g|473 ml/],
  ['As written', 'Double', /4 cups/],
  ['Imperial', 'Double', /4 cups/],
  ['Metric', 'Double', /about 500 g|946 ml/],
] as const;
// The old amount, at own and at double.
const OLD = /\b(?:120|240) ?g\b/;

const says = async (shown: any, wanted: RegExp) => {
  await expect(shown).toContainText(wanted);
  await expect(shown).not.toContainText(OLD);
};

/** The recipe page, cook mode and the shopping list of a recipe whose page is open, all saying the new amount. */
export async function seesCorrected({ app, screen, browser }: { app: any; screen: any; browser: any }, recipe: Corrected) {
  const page = new URL(await browser.url()).pathname;
  const ingredients = screen.getByTestId('recipe-ingredients');
  const press = (group: string, button: string) => screen.getByRole('group', { name: group }).getByRole('button', { name: button }).click();
  // The button of the size already shown cannot be pressed, and a recipe opens at its own.
  let shown = 'Original';
  for (const [units, size, wanted] of VIEWS) {
    await press('Units', units);
    if (size !== shown) await press('Servings', shown = size);
    await says(ingredients, wanted);
    await screen.getByRole('button', { name: 'Start cooking' }).click();
    await says(browser.locator('[data-testid="step-ingredients"]'), wanted);
    await screen.getByRole('button', { name: 'Exit cooking' }).click();
  }
  await press('Units', 'Metric');
  await press('Servings', 'Original');
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await says(browser.locator('dialog[open] ul[aria-label="What will be added"]'), /473 ml|about 250 g/);
  await screen.getByRole('button', { name: /^Add 1 item/ }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toBeVisible();
  await app.open('/shopping');
  await says(browser.locator(`li:has-text("${recipe.name}")`).first(), /473 ml|about 250 g/);
  await app.open(page);
}
