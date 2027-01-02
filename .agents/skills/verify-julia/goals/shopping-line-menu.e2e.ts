import { test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

import { look, madeUpHousehold, openSignedIn, record, stored, type, watched } from './phone.ts';

const ITEMS = ['Milk', 'Bananas', 'Apples', 'Eggs', 'Bread'];
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('a member uses the shopping line menu by finger', async ({ app, device, screen }) => {
  await madeUpHousehold();
  await app.open();
  await watched(screen, 'menu', async () => {
    const field = screen.getByPlaceholder('Add an item');
    await openSignedIn({ device, screen }, '/shopping', field);
    // Inside the page: Chrome's own "Save password?" bar has a Save button too.
    const save = screen.getByRole('document').getByRole('button', 'Save');
    const box = (name: string) => screen.getByRole('checkbox', name);
    // By the line's menu button: the phone's tree may go on naming a tick box by the old name.
    const inAisle = (aisle: string, name: string) => screen.getByRole('group', aisle).getByRole('button', `Menu for ${name}`);
    const openMenu = async (name: string) => {
      await screen.getByRole('button', `Menu for ${name}`).tap();
      await expect(screen.getByRole('button', `Remove ${name}`)).toBeVisible();
    };
    for (const item of ITEMS) {
      await type(field, item);
      await screen.getByRole('button', 'Add').tap();
      await expect(box(item)).toBeVisible();
    }
    await device.dismissKeyboard();
    await look(screen, 'menu-01-five-lines');

    await openMenu('Milk');
    await look(screen, 'menu-02-menu-open');
    await screen.getByRole('button', 'Change name or amount of Milk').tap();
    const boxes = screen.getByRole('document').getByRole('textbox');
    await expect(save).toBeVisible();
    await look(screen, 'menu-03-change-boxes');
    const count = await boxes.count();
    await type(boxes.nth(count - 2), 'Oat milk');
    await type(boxes.nth(count - 1), '2 cartons');
    await device.dismissKeyboard();
    await save.tap();
    await expect(screen.getByText('Oat milk')).toBeVisible();
    await expect(screen.getByRole('button', 'Menu for Oat milk')).toBeVisible();
    await expect(screen.getByText('2 cartons').or(screen.getByRole('group', '2 cartons')).first()).toBeVisible();
    await look(screen, 'menu-04-name-and-amount-changed');

    await openMenu('Oat milk');
    await screen.getByRole('button', 'Move to another aisle: Oat milk').tap();
    await look(screen, 'menu-05-aisle-picker');
    await screen.getByRole('button', 'Bakery').tap();
    await expect(inAisle('Bakery', 'Oat milk')).toBeVisible();
    await look(screen, 'menu-06-moved-to-bakery');

    await openMenu('Bananas');
    await screen.getByRole('button', 'Remove Bananas').tap();
    await expect(screen.getByRole('button', 'Undo removing Bananas')).toBeVisible();
    await look(screen, 'menu-07-bananas-removed');
    await pause(6000);
    await expect(box('Bananas')).toHaveCount(0);

    await openMenu('Apples');
    await screen.getByRole('button', 'Remove Apples').tap();
    await screen.getByRole('button', 'Undo removing Apples').tap();
    await expect(box('Apples')).toBeVisible();
    await pause(6000);
    await expect(box('Apples')).toBeVisible();
    await look(screen, 'menu-08-apples-removed-and-undone');

    await screen.getByText('Eggs').last().tap();
    await expect(screen.getByText('Done (1)')).toBeVisible();
    await pause(3000);
    await look(screen, 'menu-09-tap-ticked-eggs');

    const words = await screen.getByText('Bread').last().boundingBox();
    const y = words!.y + words!.height / 2;
    await screen.swipe({ from: { x: words!.x + 10, y }, to: { x: words!.x + 450, y }, duration: 300 });
    await expect(screen.getByRole('button', 'Frozen Foods')).toBeVisible();
    await look(screen, 'menu-10-swipe-opens-picker');
    await screen.getByRole('button', 'Frozen Foods').tap();
    await expect(inAisle('Frozen Foods', 'Bread')).toBeVisible();
    await look(screen, 'menu-11-swipe-moved-bread');

    await pause(3000);
    const shopping = await stored('shopping');
    const aisles = await stored('aisles');
    record('menu-stored', { shopping, aisles });
    const of = (name: string) => shopping.find(item => item.name === name);
    expect(of('Oat milk')).toMatchObject({ typed: '2 cartons', done: false });
    expect(of('Milk')).toBeUndefined();
    expect(of('Bananas')).toBeUndefined();
    expect(of('Apples')).toMatchObject({ done: false });
    expect(of('Eggs')).toMatchObject({ done: true });
    expect(aisles.map(kept => kept.aisle).sort()).toEqual(['bakery', 'frozen']);
    expect(shopping.length).toBe(4);
  });
});
