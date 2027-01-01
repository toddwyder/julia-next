// Recipes that say their servings in words get plus and minus. A published soup that says "Serves six
// to eight" is imported; it has no method, so a short invented recipe that says "Serves four" is
// pasted for cook mode and for the edit screen. Each is read at its own number, where its words stand
// as they are, and after plus and minus: the amounts, the shopping checklist and cook mode. Two AI
// reads. Nothing goes on the shopping list, and both recipes are deleted at the end.
import { awaitReview, keepReviewed, pasteAndRead, type Steps } from '../../card-run.ts';

const SOUP = 'https://app.ckbk.com/recipe/orle52259c03s001r013/red-bean-soup';
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export default (async ({ page, base, see, say }) => {
  const control = page.getByRole('group', { name: 'Servings' });
  const more = control.getByRole('button', { name: 'More servings' });
  const fewer = control.getByRole('button', { name: 'Fewer servings' });
  const beside = async () => flat(await control.getByRole('status').innerText());
  const shows = (text: string) => page.getByText(text, { exact: true }).first().isVisible();
  const ingredients = async () => flat(await page.getByTestId('recipe-ingredients').first().innerText());
  /** Presses a button that is there; before the work there is no plus or minus to press. */
  const tap = async (button: typeof more) => { if (await button.count()) await button.click(); };

  /** What this run has kept, to be deleted however it ends. */
  const kept: string[] = [];
  const noteKept = () => { if (/\/recipes\/(?!import)[^/]+$/.test(page.url())) kept.push(page.url()); };
  const remove = async (address: string) => {
    await page.goto(address);
    await page.getByTestId('recipe-title').waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(url => url.pathname === '/recipes', { timeout: 30_000 });
  };

  try {
    await pasteAndRead(page, base, SOUP);
    await awaitReview(page);
    try {
      // The page publishes no method, so Keep first asks whether to keep it without.
      await page.getByRole('button', { name: 'Keep', exact: true }).click();
      await page.getByText(/This recipe has no preparation/).waitFor({ timeout: 30_000 });
      await keepReviewed(page);
    } finally {
      noteKept();
    }
    await control.waitFor();
    say(`  soup as imported: ${await beside()}; ${await ingredients()}`);
    await see('The soup says "Serves six to eight", as its page does', await shows('Serves six to eight'));
    await see('Beside plus and minus it says "Servings: 6"', await beside() === 'Servings: 6' && await more.count() === 1 && await fewer.count() === 1);
    await see('At its own size the soup has 4 cups of beef broth', /(^| )4 cups beef broth/.test(await ingredients()));
    await tap(more);
    await see('After plus it says "Servings: 7" and 4⅔ cups of beef broth', await beside() === 'Servings: 7' && /4⅔ cups beef broth/.test(await ingredients()));
    await see('After plus the soup still says "Serves six to eight"', await shows('Serves six to eight') && await beside() === 'Servings: 7');
    await page.getByRole('button', { name: 'Add to shopping list' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
    const broth = dialog.locator('li', { hasText: /beef broth/i }).first();
    await broth.waitFor();
    await dialog.getByText('Checking your list and staples').waitFor({ state: 'hidden' });
    say(`  shopping checklist: ${flat(await broth.innerText())}`);
    await see('The shopping checklist has 4⅔ cups of beef broth', /4⅔ cups/.test(flat(await broth.innerText())));
    await page.keyboard.press('Escape');
    await tap(fewer);
    await tap(fewer);
    await see('After minus twice it says "Servings: 5" and 3⅓ cups of beef broth', await beside() === 'Servings: 5' && /3⅓ cups beef broth/.test(await ingredients()));

    const title = `Servings In Words ${Date.now().toString(36)}`;
    await pasteAndRead(page, base, `${title}\nIngredients\n4 cups vegetable broth\n2 carrots\nMethod\nSimmer the carrots in the broth for 20 minutes.`);
    await awaitReview(page);
    await page.getByLabel('Serves or makes').fill('Serves four');
    try {
      await keepReviewed(page);
    } finally {
      noteKept();
    }
    await control.waitFor();
    await see('The pasted recipe says "Serves four" and "Servings: 4"', await shows('Serves four') && await beside() === 'Servings: 4');
    await tap(more);
    await see('After plus it says "Servings: 5" and 5 cups of broth', await beside() === 'Servings: 5' && /(^| )5 cups vegetable broth/.test(await ingredients()));
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const details = page.locator('main details').first();
    await details.evaluate(element => { (element as HTMLDetailsElement).open = true; });
    const cooking = flat(await page.locator('main').innerText());
    say(`  cook mode: ${cooking}`);
    await see('Cook mode says "servings 5" and 5 cups of broth', /Amounts are scaled: servings 5\./.test(cooking) && /(^| )5 cups vegetable broth/.test(cooking));
    await page.getByRole('button', { name: 'Exit cooking' }).click();

    await page.goto(`${kept.at(-1)}/edit`);
    await page.getByRole('heading', { name: 'Edit the recipe' }).waitFor({ timeout: 30_000 });
    await see('The edit screen has 4 in Servings', await page.getByLabel('Servings', { exact: true }).inputValue() === '4');
    await page.getByLabel('Title', { exact: true }).fill(`${title} renamed`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForURL(url => !url.pathname.endsWith('/edit'), { timeout: 30_000 });
    await page.reload();
    await control.waitFor();
    await see('After only the title is changed it still says "Serves four" and "Servings: 4"',
      await page.getByRole('heading', { name: `${title} renamed` }).isVisible() && await shows('Serves four') && await beside() === 'Servings: 4');
  } finally {
    for (const address of kept) await remove(address).catch(error => say(`  NOT DELETED ${address}: ${error.message.split('\n')[0]}`));
  }
}) satisfies Steps;
