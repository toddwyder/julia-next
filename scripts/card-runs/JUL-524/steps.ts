// Todd's case: the 67 recipes to be imported, 44 with a guessed number written as "about 4 servings"
// and the rest with none. Two short invented recipes are pasted and kept that way, their servings
// changed on the edit screen, and both deleted at the end. Two AI reads. Before the work there is no
// Servings box, so nothing is saved there.
import type { Request } from 'playwright';

import { awaitReview, keepReviewed, pasteAndRead, type Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';

export default (async ({ page, base, see, say }) => {
  const stamp = Date.now().toString(36);
  const control = page.getByRole('group', { name: 'Servings' });
  const title = page.getByTestId('recipe-title');
  const box = page.getByLabel('Servings', { exact: true });
  const shows = async (text: string) => page.getByText(text, { exact: true }).first().isVisible();
  const beside = async (text: string) => (await control.getByRole('status').innerText()).trim() === text;
  const ingredients = () => page.getByTestId('recipe-ingredients').first().innerText();

  /** What this run has kept, to be deleted however it ends. */
  const kept: string[] = [];
  const keep = async (name: string, ingredient: string, made: string) => {
    await pasteAndRead(page, base, `${name}\nIngredients\n${ingredient}\n2 cups water\nMethod\nSimmer everything for 10 minutes.`);
    await awaitReview(page);
    await page.getByLabel('Serves or makes').fill(made);
    try {
      await keepReviewed(page);
    } finally {
      // Keep may have opened the recipe and then failed to show it.
      if (/\/recipes\/(?!import)[^/]+$/.test(page.url())) kept.push(page.url());
    }
    return page.url();
  };
  const edit = async (recipe: string) => {
    await page.goto(`${recipe}/edit`);
    await page.getByRole('heading', { name: 'Edit the recipe' }).waitFor({ timeout: 30_000 });
  };
  const save = async () => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForURL(address => !address.pathname.endsWith('/edit'), { timeout: 30_000 }).catch(() => {});
  };
  const reopen = async (recipe: string) => {
    await page.goto(recipe);
    await title.waitFor();
    await control.waitFor();
  };
  const remove = async (recipe: string) => {
    await reopen(recipe);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await page.waitForURL(address => address.pathname === '/recipes', { timeout: 30_000 });
  };

  try {
    const guessed = await keep(`Servings Check Oats ${stamp}`, '1 cup oats', 'about 4 servings');
    await see('The recipe page says "Serves about 4"', await shows('Serves about 4'));
    await see('Beside plus and minus it says "Servings: about 4"', await beside('Servings: about 4'));
    await control.getByRole('button', { name: 'Double' }).click();
    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    await see('Cook mode, doubled, says "servings about 8"', await page.getByText(/Amounts are scaled: servings about 8\./).isVisible());
    await page.getByRole('button', { name: 'Exit cooking' }).click();

    await edit(guessed);
    if (!await box.count()) {
      await see('The edit screen shows the servings', false);
      return;
    }
    await see('The edit screen shows 4 in Servings, with the words "about 4 servings" beside it',
      await box.inputValue() === '4' && await shows('Now: about 4 servings'));
    await page.getByLabel('Title').fill(`Servings Check Porridge ${stamp}`);
    await save();
    await reopen(guessed);
    await see('A change of title alone keeps "about"', await shows('Serves about 4') && await beside('Servings: about 4'));

    const amounts = await ingredients();
    await edit(guessed);
    await box.fill('6');
    await save();
    await reopen(guessed);
    await see('6 is saved and is there after a reload, without "about"', await shows('Serves 6') && await beside('Servings: 6'));
    await see('The ingredient amounts are as they were', await ingredients() === amounts);

    // The household's account only: the preview's library is in the browser and saves with no connection.
    if (base === LIVE) {
      const reports: string[] = [];
      const listen = (request: Request) => {
        if (request.url() === `${base}/api/recipe-events`) reports.push(request.postData() ?? '');
      };
      page.on('request', listen);
      await edit(guessed);
      await box.fill('8');
      await page.context().setOffline(true);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      // Back at once, before the save gives up: only "no connection" is to be reported, not a failure.
      await page.waitForTimeout(500);
      await page.context().setOffline(false);
      await page.waitForURL(address => !address.pathname.endsWith('/edit'), { timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(3000);
      page.off('request', listen);
      say(`  reports: ${reports.join(' ')}`);
      await see('A Save pressed with no connection is reported', reports.some(sent => sent.includes('"turned-away"') && sent.includes('"offline"')));
      await reopen(guessed);
      await see('That Save went through once the connection was back', await shows('Serves 8'));
    }

    const bare = await keep(`Servings Check Barley ${stamp}`, '1 cup barley', '');
    await edit(bare);
    await see('A recipe with no servings has an empty box', await box.inputValue() === '');
    await box.fill('4');
    await save();
    await reopen(bare);
    await control.getByRole('button', { name: 'More servings' }).click();
    const up = await beside('Servings: 5');
    await control.getByRole('button', { name: 'Fewer servings' }).click();
    await see('Given 4, it says "Serves 4" and plus and minus work from 4', up && await shows('Serves 4') && await beside('Servings: 4'));
  } finally {
    await page.context().setOffline(false);
    for (const recipe of kept) await remove(recipe).catch(error => say(`  LEFT BEHIND ${recipe}: ${(error as Error).message.split('\n')[0]}`));
  }
}) satisfies Steps;
