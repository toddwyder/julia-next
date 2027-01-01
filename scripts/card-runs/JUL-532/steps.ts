// JUL-532: a browser that will not keep the note of an add says so. On the live site this browser's
// storage is filled until Chrome itself refuses the note, with just room left for what the database
// writes there, and its writes are held back, so the report can be seen to leave first. A second
// browser shows the item arriving. A preview has only the practice list, which keeps no note, so
// there the note alone is refused and the run shows a typed item listed as before.
import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { password, signIn, signInPage } from '../../test-session.ts';

// Characters left free: more than the database's own entry and the held report, less than a note.
const ROOM = 320;
const HELD = 2_500;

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
  const listed = async (name: string) => await row(page, name).isVisible() && !await page.getByText('Julia could not save that change.').isVisible();

  await open(page);
  // A long name makes a long note, which keeps it well over the room left.
  const item = `two large tins of chopped plum tomatoes ${stamp}`;
  if (base !== LIVE) {
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'julia.unsent-shopping.v1') throw new DOMException('full', 'QuotaExceededError');
        write.call(this, key, value);
      };
    });
    await add(item);
    await see('A typed item is listed on the practice list with no complaint, as before', await listed(item));
    return;
  }

  const context = await page.context().browser()!.newContext({ viewport: { width: 420, height: 900 } });
  const other = await context.newPage();
  const emptied = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('julia-532-')).forEach(key => localStorage.removeItem(key)));
  try {
    await signInPage(other, base, await signIn(await password(false)));
    await open(other);
    // The list's own first writes to storage are behind it before it is filled.
    await page.waitForTimeout(3000);
    const full = await page.evaluate(room => {
      localStorage.setItem('julia-532-room', 'x'.repeat(room));
      let size = 1 << 22;
      for (let n = 0; size >= 1; n += 1) {
        try { localStorage.setItem(`julia-532-${n}`, 'x'.repeat(size)); } catch { size >>= 1; }
      }
      let refusal = 'nothing refused';
      try { localStorage.setItem('julia-532-probe', 'x'.repeat(room)); } catch (error) { refusal = (error as Error).name; }
      localStorage.removeItem('julia-532-room');
      return refusal;
    }, ROOM);
    say(`  storage filled but for ${ROOM} characters; the browser answers ${full}`);

    await page.route(/Firestore\/Write\/channel/, async route => {
      await new Promise(done => setTimeout(done, HELD));
      // unreported: the page may be gone by now
      await route.continue().catch(() => {});
    });
    const reported = page.waitForResponse(response => response.url().endsWith('/api/recipe-events')
      && (response.request().postData() ?? '').includes('"not-kept"'), { timeout: 60_000 }).catch(() => null); // unreported: not seeing it is what the run records
    const started = Date.now();
    await add(item);
    const response = await Promise.race([reported, shows(other, item).then(() => null)]);
    const first = response ? `the report, after ${Date.now() - started} ms` : 'no report before the item arrived';
    const early = response !== null && !await row(other, item).isVisible();
    const arrived = await shows(other, item);
    say(`  first came ${first}; the second browser had the item ${arrived ? `after ${Date.now() - started} ms` : 'never'}`);
    if (response) say(`  reported: ${response.request().postData()} answered ${response.status()}`);
    await see('The item reaches the other open browser', arrived);
    await see('The adding screen lists it with no complaint', await listed(item));
    await see('The report is taken while the item is still on its way', early && response!.status() === 204);
    await see('The report says the kind of change and of failure, and nothing else',
      response !== null && response.request().postData() === JSON.stringify({ action: 'shopping-add', outcome: 'failed', code: 'not-kept' }));

    await page.unroute(/Firestore\/Write\/channel/);
  } finally {
    // The shared list is left as it was found. Storage has room again for that.
    await emptied();
    if (await row(page, item).isVisible()) {
      await row(page, item).locator('input').click();
      await page.waitForTimeout(3000);
      await page.getByRole('button', { name: 'Clear completed' }).click();
      await page.locator('dialog[open]').getByRole('button', { name: 'Clear', exact: true }).click();
      await page.waitForTimeout(3000);
    }
    await context.close();
  }
}) satisfies Steps;
