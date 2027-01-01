import { test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

import { look, madeUpHousehold, openSignedIn, record, stored, type, watched } from './phone.ts';

const TITLE = 'Pretend Lentil Pot';

test('a member types and changes a recipe time and servings by finger', async ({ app, device, screen }) => {
  await madeUpHousehold();
  await app.open();
  await watched(screen, 'boxes', async () => {
    const title = screen.getByPlaceholder(/^recipe title$/i);
    // Chrome on Android gives a labelled box its label as the hint.
    const servings = screen.getByPlaceholder(/^servings$/i);
    const time = screen.getByPlaceholder(/^total time$/i);
    await openSignedIn({ device, screen }, '/recipes/new', title);
    const typeInto = async (box: any, words: string) => {
      await device.dismissKeyboard();
      await screen.scrollUntilVisible(box);
      await type(box, words);
    };
    const press = async (button: any) => {
      await device.dismissKeyboard();
      await screen.scrollUntilVisible(button);
      await button.tap();
    };
    await typeInto(title, TITLE);
    await typeInto(servings, '4');
    await typeInto(time, '1 h 30');
    await device.dismissKeyboard();
    await look(screen, 'boxes-01-typed');
    await press(screen.getByRole('button', 'Save Recipe'));
    await expect(screen.getByText('Serves 4')).toBeVisible();
    await expect(screen.getByText('90 min')).toBeVisible();
    await look(screen, 'boxes-02-saved');

    const row = screen.getByRole('link', TITLE);
    await openSignedIn({ device, screen }, '/recipes', row.first());
    await row.first().tap();
    await expect(screen.getByText('Serves 4')).toBeVisible();
    await expect(screen.getByText('90 min')).toBeVisible();
    await look(screen, 'boxes-03-opened-from-the-library');

    await press(screen.getByRole('link', 'Edit'));
    await expect(screen.getByRole('heading', 'Edit the recipe')).toBeVisible();
    await look(screen, 'boxes-04-edit');
    await typeInto(servings, '6');
    await typeInto(time, '45');
    await device.dismissKeyboard();
    await look(screen, 'boxes-05-changed');
    await press(screen.getByRole('button', 'Save'));
    await expect(screen.getByText('Serves 6')).toBeVisible();
    await expect(screen.getByText('45 min')).toBeVisible();
    await look(screen, 'boxes-06-new-values');

    await new Promise(resolve => setTimeout(resolve, 3000));
    const recipes = await stored('recipes');
    record('boxes-stored', recipes);
    expect(recipes.length).toBe(1);
    expect(recipes[0]).toMatchObject({ title: TITLE, yield: '6', totalMinutes: 45 });
  });
});
