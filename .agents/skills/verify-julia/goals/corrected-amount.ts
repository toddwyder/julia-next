// A corrected amount is used everywhere (JUL-549): two invented recipes, each with one line in two
// measures and with preparation words, read as 1 cup with the note "120 g, sifted" and corrected to
// 2 cups, beside a line nobody touches. One is corrected on the edit screen and one on the review
// screen. The browser answers the reading itself, so no AI is asked for it.
import { expect } from 'e2e';

export const CORRECTED = [
  { title: 'Invented Corrected Scones', name: 'invented flour', neighbour: 'pretend oil' },
  { title: 'Invented Reviewed Scones', name: 'imaginary flour', neighbour: 'make-believe oil' },
] as const;
type Corrected = typeof CORRECTED[number];

const linesOf = ({ name, neighbour }: Corrected) => [`1 cup (120 g) ${name}, sifted`, `3 tbsp ${neighbour}`];
const stepOf = ({ name }: Corrected) => `Sift the ${name}.`;
export const pastedText = (recipe: Corrected) => `${recipe.title}\nIngredients\n${linesOf(recipe).join('\n')}\nMethod\n${stepOf(recipe)}`;

export const readingOf = ({ name, neighbour }: Corrected) => ({
  reading: {
    version: 1,
    ingredients: [
      { id: 'flour', line: 0, quantity: 1, unit: 'cup', name, notes: '120 g, sifted' },
      { id: 'oil', line: 1, quantity: 3, unit: 'tablespoon', name: neighbour, notes: null },
    ],
    steps: [{ line: 0, uses: [{ ingredientId: 'flour', share: 1 }] }],
  },
});

/** An amount as a whole number of its own: "12 cups" does not say "2 cups". */
const whole = (amounts: string) => new RegExp(`(?<![\\d.,/½¼¾⅓⅔⅛])(?:${amounts})(?![\\p{L}\\d])`, 'u');
// The corrected line at own size and double, and the line nobody touched. Metric has a weight by the
// ingredient, or the cups in millilitres.
const VIEWS = [
  ['As written', 'Original', '2 cups', '3 tablespoons'],
  ['Imperial', 'Original', '2 cups', '3 tablespoons'],
  ['Metric', 'Original', 'about 250 g|473 ml', '44 ml'],
  ['As written', 'Double', '4 cups', '¼ cup \\+ 2 tablespoons'],
  ['Imperial', 'Double', '4 cups', '¼ cup \\+ 2 tablespoons'],
  ['Metric', 'Double', 'about 500 g|946 ml', '89 ml'],
] as const;
// The old amount, at own and at double.
const OLD = /\b(?:120|240) ?g\b/;
const LISTED = 'about 500 g|946 ml';

const says = async (row: any, wanted: string) => {
  await expect(row).toContainText(whole(wanted));
  await expect(row).not.toContainText(OLD);
};

/** The recipe page, cook mode and the shopping list of a recipe whose page is open, all saying the new amount. */
export async function seesCorrected({ app, screen, browser }: { app: any; screen: any; browser: any }, recipe: Corrected) {
  const page = new URL(await browser.url()).pathname;
  const row = (within: string, name: string) => browser.locator(`${within} li:has-text("${name}")`).first();
  const press = (group: string, button: string) => screen.getByRole('group', { name: group }).getByRole('button', { name: button }).click();
  // The button of the size already shown cannot be pressed, and a recipe opens at its own.
  let shown = 'Original';
  for (const [units, size, wanted, untouched] of VIEWS) {
    await press('Units', units);
    if (size !== shown) await press('Servings', shown = size);
    const flour = row('[data-testid="recipe-ingredients"]', recipe.name);
    await says(flour, wanted);
    await expect(flour).toContainText('sifted');
    await says(row('[data-testid="recipe-ingredients"]', recipe.neighbour), untouched);
    await screen.getByRole('button', { name: 'Start cooking' }).click();
    await says(row('[data-testid="step-ingredients"]', recipe.name), wanted);
    await screen.getByRole('button', { name: 'Exit cooking' }).click();
  }
  // The list, at Double in Metric, where the last view left the page.
  await screen.getByRole('button', { name: 'Add to shopping list' }).click();
  await says(row('dialog[open] ul[aria-label="What will be added"]', recipe.name), LISTED);
  await says(row('dialog[open] ul[aria-label="What will be added"]', recipe.neighbour), '89 ml');
  await screen.getByRole('button', { name: /^Add 2 items/ }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'added.' })).toBeVisible();
  await app.open('/shopping');
  await says(row('main', recipe.name), LISTED);
  await says(row('main', recipe.neighbour), '89 ml');
  await app.open(page);
}
