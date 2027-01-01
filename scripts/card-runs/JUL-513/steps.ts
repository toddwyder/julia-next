// JUL-513: the check plan of the timing release, its lines 1 to 5 word for word (agreed 1 January).
// On the live site two browser profiles, each signed in by itself, share the test household's list.
// B is a Chrome of its own (scripts/card-runs/JUL-513/phone-b.ts), so that behind another tab its page
// truly hides. A preview has no shared list, so there the run only shows the practice list adding and
// ticking as before.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from 'playwright';

import type { Steps } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { password, signIn, signInPage } from '../../test-session.ts';
import { phoneB } from './phone-b.ts';

const LINES = [
  'In A a person types "table salt" and presses Add. B shows "table salt" within 5 seconds.',
  'In B they tick "table salt". A shows it ticked within 5 seconds.',
  'B stays behind another tab for 10 minutes; in A they add "oregano". They go back to B: "oregano" is there within 5 seconds.',
  'B is closed. In A they add "cumin". B is opened on the shopping list: "cumin" is there within 5 seconds of the list appearing. Straight after, A adds "paprika": B shows it within 5 seconds.',
  'Afterwards `pnpm observe` shows one line for the "table salt" add with a time for each part (tap to server, server to listener, listener to screen), together no more than what the clock in line 1 showed, and without the words "table salt" (or, where the second look brought it, tap to server and server to second look).',
];
const NAMES = ['table salt', 'oregano', 'cumin', 'paprika'];
const WITHIN = 5_000;
const AWAY = 10 * 60_000;

export default (async ({ page, base, see, say }) => {
  const live = base === LIVE;
  // An emulator build on this computer tries the same lines, with a short wait in line 3.
  const local = new URL(base).hostname === 'localhost';
  const away = local && process.env.JULIA_CARD_AWAY_MS ? Number(process.env.JULIA_CARD_AWAY_MS) : AWAY;

  const ready = async (on: Page) => {
    await on.getByRole('textbox', { name: 'Add an item' }).and(on.locator(':enabled')).waitFor();
    await on.getByText('Opening the shopping list...').waitFor({ state: 'detached' });
  };
  const open = async (on: Page) => {
    await on.goto(`${base}/shopping`);
    await ready(on);
  };
  const row = (on: Page, name: string) => on.locator('main li > label').filter({ has: on.getByText(name, { exact: true }) });
  const type = async (on: Page, name: string) => {
    await on.getByRole('textbox', { name: 'Add an item' }).fill(name);
    const pressed = Date.now();
    await on.getByRole('button', { name: 'Add', exact: true }).click();
    return pressed;
  };
  /** Milliseconds from `from` until it is so, or null after a minute. */
  const taken = (what: Promise<unknown>, from: number) => what.then(() => Date.now() - from, () => null);
  const shows = (on: Page, name: string, from: number) => taken(row(on, name).first().waitFor({ timeout: 60_000 }), from);
  const told = (what: string, ms: number | null) => say(`  ${what}: ${ms === null ? 'not within 60 s' : `${(ms / 1000).toFixed(2)} s`}`);
  const inTime = (ms: number | null) => ms !== null && ms <= WITHIN;
  /** Takes these names off the list: ticks them, then clears what is done. */
  const clear = async (on: Page) => {
    let ticked = false;
    for (const name of NAMES) {
      const left = row(on, name).locator('input:not(:checked)');
      while (await left.filter({ visible: true }).count()) {
        await left.filter({ visible: true }).first().click();
        await on.waitForTimeout(500);
      }
      ticked ||= await row(on, name).count() > 0;
    }
    if (!ticked) return;
    await on.waitForTimeout(3000);
    await on.getByRole('button', { name: 'Clear completed' }).click();
    await on.locator('dialog[open]').getByRole('button', { name: 'Clear', exact: true }).click();
    await on.waitForTimeout(3000);
  };

  await open(page);
  if (!live && !local) {
    const first = `pears ${Date.now()}`;
    await type(page, first);
    await row(page, first).locator('input').click();
    await see('On a preview, which has no shared list: a typed item is listed, and ticking it offers "Ticked off" with Undo, as before',
      await page.getByRole('button', { name: `Undo ticking ${first}` }).isVisible() && await page.getByText(`Ticked off ${first}`).isVisible());
    return;
  }

  const phone = await phoneB();
  try {
    let b = await phone.start();
    await signInPage(b, base, await signIn(await password(false)));
    await open(b);
    await clear(page);
    await b.reload();
    await ready(b);

    // 1
    const pressed = await type(page, 'table salt');
    const first = await shows(b, 'table salt', pressed);
    told('line 1, B shows "table salt"', first);
    await see(LINES[0], inTime(first));

    // 2
    await row(b, 'table salt').locator('input').click();
    const ticked = await taken(row(page, 'table salt').locator('input:checked').waitFor({ state: 'attached', timeout: 60_000 }), Date.now());
    told('line 2, A shows it ticked', ticked);
    await page.locator('main details > summary').click().catch(() => {}); // unreported: nothing is done yet, which the picture shows
    await see(LINES[1], inTime(ticked));

    // 3
    say(`  line 3, B behind another tab for ${away / 1000} s`);
    const hidden = await phone.behindAnotherTab(b, async () => {
      await page.waitForTimeout(away / 2);
      await type(page, 'oregano');
      await page.waitForTimeout(away / 2);
    }, 'oregano');
    say(`  line 3, B's page said it was ${hidden.states.join(', ')} while behind, and ${hidden.back} after going back`);
    told('line 3, "oregano" in B after going back', hidden.ms);
    b = hidden.page;
    await see(LINES[2], hidden.states.every(state => state === 'hidden') && hidden.back === 'visible' && inTime(hidden.ms));

    // 4
    await phone.close();
    await type(page, 'cumin');
    await row(page, 'cumin').waitFor();
    await page.waitForTimeout(3000);
    b = await phone.start();
    await open(b);
    const opened = await shows(b, 'cumin', Date.now());
    told('line 4, "cumin" after the list appeared', opened);
    const straight = await shows(b, 'paprika', await type(page, 'paprika'));
    told('line 4, "paprika" in B', straight);
    await see(LINES[3], inTime(opened) && inTime(straight));

    // 5
    const line = await tableSaltLine(pressed);
    say(`  line 5: ${line.length} line(s)${line.map(one => `\n    ${one}`).join('')}`);
    const part = (name: string) => {
      const found = new RegExp(`${name} (under )?([\\d.]+) (ms|s)`).exec(line[0] ?? '');
      // A part said as "under" is smaller than the doubt of the clocks, and adds nothing to the sum.
      return !found ? null : found[1] ? 0 : Number(found[2]) * (found[3] === 's' ? 1000 : 1);
    };
    // What the second look brought, the listener never paints: then its two parts are the whole way.
    const looked = line[0]?.includes('second look had it') ?? false;
    say(`  line 5: the ${looked ? 'second look' : 'listener'} brought it`);
    const parts = (looked ? ['tap→server', 'second look had it'] : ['tap→server', 'server→listener', 'listener→screen']).map(part);
    const sum = parts.every(one => one !== null) ? parts.reduce<number>((total, one) => total + one!, 0) : null;
    say(`  line 5: the parts together ${sum === null ? 'cannot be added' : `${sum} ms`}, line 1's clock ${first === null ? 'none' : `${first} ms`}`);
    await page.setContent(`<pre style="white-space:pre-wrap">${(line.join('\n') || 'pnpm observe shows no line for this add').replaceAll('<', '&lt;')}\n\nparts together: ${sum ?? 'none'} ms; line 1: ${first ?? 'none'} ms</pre>`);
    await see(LINES[4], line.length === 1 && sum !== null && first !== null && sum <= first && !line[0].includes('table salt'));

    // Leaves the shared list as it was found.
    await open(page);
    await clear(page);
  } finally {
    await phone.remove();
  }
}) satisfies Steps;

/** What `pnpm observe` prints for the add made at `pressed`, once both browsers' halves have had time to arrive. */
async function tableSaltLine(pressed: number): Promise<string[]> {
  const root = resolve(import.meta.dirname, '../../..');
  let found: string[] = [];
  for (let tries = 0; tries < 6; tries += 1) {
    const { stdout } = await promisify(execFile)('pnpm', ['-s', 'observe', '--since', '40m', '--tests'], { cwd: root, maxBuffer: 10_000_000, timeout: 120_000 });
    found = stdout.split('\n').filter(one => {
      const added = / add of an item added (\S+):/.exec(one);
      return added !== null && Math.abs(Date.parse(added[1]) - pressed) < 2000;
    });
    if (found.some(one => one.includes('listener→screen') || one.includes('second look had it'))) break;
    await new Promise(done => setTimeout(done, 15_000));
  }
  return found;
}
