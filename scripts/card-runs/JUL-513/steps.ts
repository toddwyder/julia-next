// JUL-513: a shopping-list change that is slow to reach the household is reported with its seconds,
// and the cook sees the same list. On the live site two phones share the test household's list, and
// one phone's writes are then held back 14 seconds. A preview has no shared list, so there the run
// shows the practice list adding and ticking with the words it had.
import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { password, signIn, signInPage } from '../../test-session.ts';

const HELD = 14_000;

export default (async ({ page, base, see, say }) => {
  const stamp = new Date().toISOString().slice(11, 19).replaceAll(':', '');
  const open = async (on: typeof page) => {
    await on.goto(`${base}/shopping`);
    await on.getByRole('textbox', { name: 'Add an item' }).and(on.locator(':enabled')).waitFor();
    await on.getByText('Opening the shopping list...').waitFor({ state: 'detached' });
  };
  const row = (on: typeof page, name: string) => on.locator('main li > label').filter({ has: on.getByText(name, { exact: true }) });
  const add = async (name: string) => {
    await page.getByRole('textbox', { name: 'Add an item' }).fill(name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await row(page, name).waitFor();
  };
  const shows = (on: typeof page, name: string) => row(on, name).waitFor({ timeout: 60_000 }).then(() => true, () => false);

  await open(page);
  const first = `pears ${stamp}`;
  if (base !== LIVE) {
    await add(first);
    await row(page, first).locator('input').click();
    await see('A typed item is listed, and ticking it offers "Ticked off" with Undo, as before',
      await page.getByRole('button', { name: `Undo ticking ${first}` }).isVisible() && await page.getByText(`Ticked off ${first}`).isVisible());
    return;
  }

  const context = await page.context().browser()!.newContext({ viewport: { width: 420, height: 900 } });
  const other = await context.newPage();
  try {
    await signInPage(other, base, await signIn(await password(false)));
    await open(other);
    let started = Date.now();
    await add(first);
    const arrived = await shows(other, first);
    say(`  ${first} reached the second phone in ${Date.now() - started} ms`);
    await see('An item typed on one phone shows on the other', arrived);

    const reported = page.waitForResponse(response => response.url().endsWith('/api/recipe-events')
      && (response.request().postData() ?? '').includes('"shopping-slow"'), { timeout: 45_000 }).catch(() => null); // unreported: not seeing it is what the run records
    await page.route(/Firestore\/Write\/channel/, async route => {
      await new Promise(done => setTimeout(done, HELD));
      // unreported: the page may be gone by now
      await route.continue().catch(() => {});
    });
    const second = `plums ${stamp}`;
    started = Date.now();
    await add(second);
    say(`  ${second}, writes held ${HELD} ms, reached the second phone ${await shows(other, second) ? `in ${Date.now() - started} ms` : 'never'}`);
    const response = await reported;
    if (response) say(`  reported: ${response.request().postData()} answered ${response.status()}`);
    await see('A change over 10 seconds late is reported with its measured seconds', response?.status() === 204);
    await page.unroute(/Firestore\/Write\/channel/);

    // Leaves the shared list as it was found.
    for (const name of [first, second]) await row(page, name).locator('input').click();
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: 'Clear completed' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Clear', exact: true }).click();
    await page.waitForTimeout(2000);
  } finally {
    await context.close();
  }
}) satisfies Steps;
