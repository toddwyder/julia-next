// JUL-536: a small menu on each shopping list line. The case: "mlik" was typed, bananas stand in the
// wrong aisle and the dish soap is not wanted after all. A works by mouse, B by finger.
// On the live site (and an emulator build) A and B are two Chromes with profiles of their own, signed
// in to the test household. A preview has only a practice list, so there B is a second tab of A.
import { chromium, type Locator, type Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { password, signIn, signInPage } from '../../test-session.ts';

const NAMES = ['mlik', 'milk', 'bananas', 'dish soap'];
const WITHIN = 5_000;

export default (async ({ page, base, see, say }) => {
  const shared = base === LIVE || ['localhost', '127.0.0.1'].includes(new URL(base).hostname);
  const other = shared ? await chromium.launch({ env: { PATH: process.env.PATH!, HOME: process.env.HOME! } }) : null;

  const open = async (on: Page) => {
    await on.goto(`${base}/shopping`);
    await on.getByRole('textbox', { name: 'Add an item' }).and(on.locator(':enabled')).waitFor();
    await on.getByText('Opening the shopping list...').waitFor({ state: 'detached' });
  };
  const line = (on: Page, name: string) => on.locator('main li').filter({ has: on.locator('label').getByText(name, { exact: true }) });
  // The aisle a line stands under, as its heading reads in the page (the style sheet draws small capitals).
  const heading = async (on: Page, name: string) =>
    await on.locator('main section').filter({ has: on.locator('li label').getByText(name, { exact: true }) }).locator('h2').first().textContent() ?? '';
  const within = (what: Promise<unknown>) => what.then(() => true, () => false);
  const appears = (what: Locator) => within(what.first().waitFor({ timeout: WITHIN }));
  const goes = (what: Locator) => within(what.first().waitFor({ state: 'detached', timeout: WITHIN }));
  const add = async (on: Page, name: string) => {
    await on.getByRole('textbox', { name: 'Add an item' }).fill(name);
    await on.getByRole('button', { name: 'Add', exact: true }).click();
    await line(on, name).first().waitFor();
  };
  /**
   * Takes off the list what this run made, which goes by its names: from the line's menu, or before
   * there is one by ticking. Clear completed takes everything ticked, so it is pressed only when
   * nothing else is.
   */
  const clear = async (on: Page) => {
    for (const name of NAMES) {
      const left = line(on, name).locator('input:not(:checked)').filter({ visible: true });
      while (await left.count()) {
        const menu = on.getByRole('button', { name: `Menu for ${name}` }).first();
        if (await menu.count()) {
          await menu.click();
          await on.locator('dialog[open]').getByRole('button', { name: `Remove ${name}` }).click();
        } else {
          await left.first().click();
        }
        await on.waitForTimeout(500);
      }
    }
    await on.waitForTimeout(3000);
    if (!await on.getByRole('button', { name: 'Clear completed' }).isVisible()) return;
    const ticked = await on.locator('main li').filter({ has: on.locator('input:checked') }).locator('label span').allTextContents();
    if (ticked.some(name => !NAMES.includes(name.trim()))) return;
    await on.getByRole('button', { name: 'Clear completed' }).click();
    await on.locator('dialog[open]').getByRole('button', { name: 'Clear', exact: true }).click();
    await on.waitForTimeout(2000);
  };

  try {
    await open(page);
    let b: Page;
    if (other) {
      b = await (await other.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })).newPage();
      await signInPage(b, base, await signIn(await password(false)));
    } else {
      b = await page.context().newPage();
    }
    await open(b);
    await clear(page);
    for (const name of ['mlik', 'bananas', 'dish soap']) await add(page, name);

    const finger = await b.context().newCDPSession(b);
    await finger.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    /** A finger on the middle of `target`, moved sideways by `across` before it lifts. */
    const touch = async (target: Locator, across = 0) => {
      await target.scrollIntoViewIfNeeded();
      const box = (await target.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; across && step <= 5; step += 1) await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + across * step / 5, y }] });
      await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const menu = (on: Page, name: string) => on.getByRole('button', { name: `Menu for ${name}` }).first();
    /** A button of the open dialog. The menu's own say their line after these words. */
    const choose = (on: Page, choice: string) => on.locator('dialog[open]').getByRole('button', { name: new RegExp(`^${choice}\\b`) });

    // 1
    await line(b, 'dish soap').first().waitFor({ timeout: 60_000 });
    const menus = await page.getByRole('button', { name: /^Menu for / }).count();
    const lines = await page.locator('main section li').count();
    if (menus < lines || !menus) {
      await see(1, false, 'Looked for a menu on each line', `${menus} menus on ${lines} lines`);
      await see(2, false, 'Change, move and remove from the menu', 'there is no menu');
      await see(3, false, 'The other person sees a change, and Undo', 'there is no menu to change with');
    } else {
      await menu(page, 'mlik').click();
      const mouse = await appears(choose(page, 'Change name or amount'));
      await page.keyboard.press('Escape');
      await touch(menu(b, 'mlik'));
      const byFinger = await appears(choose(b, 'Change name or amount'));
      const unticked = await line(b, 'mlik').locator('input:checked').count() === 0;
      await b.keyboard.press('Escape');
      await see(1, mouse && byFinger && unticked, 'Opened the menu of "mlik" by mouse on one screen and by finger on the other', `${menus} menus on ${lines} lines; mouse ${mouse}, finger ${byFinger}, not ticked ${unticked}`);

      // 2 and 3: change the name and amount.
      await menu(page, 'mlik').click();
      await choose(page, 'Change name or amount').click();
      await page.locator('dialog[open]').getByLabel('Name').fill('milk');
      await page.locator('dialog[open]').getByLabel('Amount').fill('2 litres');
      await choose(page, 'Save').click();
      const changed = await appears(line(b, 'milk').filter({ hasText: '2 litres' }));
      await see(3, changed, 'Changed "mlik" to "milk", 2 litres, and watched the other screen', changed ? 'the other screen shows milk, 2 litres within 5 s' : 'the other screen did not show it within 5 s');
      await see(2, await line(page, 'milk').filter({ hasText: '2 litres' }).count() === 1 && await line(page, 'mlik').count() === 0, 'Changed the name and amount from the menu', 'the line reads milk, 2 litres');

      // 2 and 3: move to another aisle.
      await menu(page, 'bananas').click();
      await choose(page, 'Move to another aisle').click();
      await choose(page, 'Frozen Foods').click();
      const moved = await appears(b.locator('main section').filter({ hasText: 'Frozen Foods' }).locator('li').filter({ hasText: 'bananas' }));
      await see(2, await heading(page, 'bananas') === 'Frozen Foods', 'Moved "bananas" from the menu', `it stands under ${await heading(page, 'bananas')}`);
      await see(3, moved, 'Moved "bananas" and watched the other screen', `the other screen ${moved ? 'shows' : 'does not show'} it under Frozen Foods within 5 s`);

      // 2 and 3: remove, and Undo.
      await menu(page, 'dish soap').click();
      await choose(page, 'Remove').click();
      const removedAt = Date.now();
      // The other screen has it ticked under Done until the Undo is past, so it is the aisles it leaves.
      const aisled = (on: Page, name: string) => line(on, name).and(on.locator('main section li'));
      const gone = await goes(aisled(b, 'dish soap'));
      const offered = await page.getByText('Removed dish soap').isVisible();
      await see(2, gone && await line(page, 'milk').count() === 1, 'Removed "dish soap" from the menu', 'only that line left the list');
      // 3 s after the click, inside the 5 the Undo is offered for.
      await page.waitForTimeout(Math.max(0, removedAt + 3000 - Date.now()));
      await page.getByRole('button', { name: 'Undo removing dish soap' }).click();
      const back = await appears(aisled(b, 'dish soap'));
      await see(3, gone && offered && back, 'Removed "dish soap", pressed Undo 3 s later, and watched the other screen', `gone ${gone}, "Removed dish soap" offered ${offered}, back ${back}`);
    }

    // 4
    await touch(line(b, await line(b, 'milk').count() ? 'milk' : 'mlik').locator('label'));
    const ticked = await appears(b.getByRole('button', { name: /^Undo ticking/ }));
    await touch(line(b, 'bananas').locator('label'), 150);
    const swiped = await appears(b.locator('dialog[open]').getByRole('heading', { name: /^Move bananas to/ }));
    if (swiped) await choose(b, 'Produce').click();
    const movedBack = swiped && await appears(page.locator('main section').filter({ hasText: 'Produce' }).locator('li').filter({ hasText: 'bananas' }));
    await see(4, ticked && movedBack, 'Tapped one line with a finger, and swiped "bananas" to Produce', `ticked ${ticked}, swipe opened the aisles ${swiped}, moved ${movedBack}`);
    say('  leaving the shared list as it was found');
    await b.waitForTimeout(3000);
    await clear(page);
  } finally {
    await other?.close();
  }
}) satisfies Steps;
