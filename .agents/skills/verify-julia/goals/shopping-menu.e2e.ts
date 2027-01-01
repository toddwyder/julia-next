// The menu of a shopping list line (JUL-536), seen by two household members with the list open on the
// test site. The first acts, by goals in plain words; the second is a browser of its own, and what it
// shows without a reload is read off its screen. Where two actions have to land together, or inside the
// five seconds of Undo, both are exact clicks. Documents are read from the server; no AI judges them.
//
// Every line this makes carries an invented word, and only lines with it are read, changed or printed.
// It fails if any other item, staple or aisle is not as it was.
import { launch } from '@e2e-dev/core';
import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';
import { web } from '@e2e-dev/web/engine';

import { TEST_SITE_FIREBASE_CONFIG } from '../../../../lib/site.ts';
import { libraryFor } from '../../../../lib/test-household.ts';
import { accessToken } from '../../../../scripts/firebase-session.mjs';
import { testSession, testSiteMember } from '../../../../scripts/test-session.ts';
import { engine, MEMBER, URL_OF_SITE } from './site.ts';

const A = testSession(TEST_SITE_FIREBASE_CONFIG, MEMBER);
const B = testSession(TEST_SITE_FIREBASE_CONFIG, testSiteMember('two'));
const PROJECT = TEST_SITE_FIREBASE_CONFIG.projectId;
const DOCUMENTS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const LIBRARY = libraryFor(MEMBER);

const MARK = 'vrelk';
const name = (word: string) => `Vrelk ${word}`;
const AISLE: Record<string, string> = { misc: 'Miscellaneous', frozen: 'Frozen Foods' };

type Shown = { name: string; amount: string; place: string };
type Document = { name: string; updateTime: string; fields: Record<string, { stringValue?: string; booleanValue?: boolean }> };

const sleep = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const order = (lines: Shown[]) => [...lines].sort((a, b) => a.name.localeCompare(b.name));

/** This run's lines as a screen shows them. Runs in the page. */
const onScreen = (mark: string) => [...document.querySelectorAll('main li')]
  .filter(line => line.querySelector(':scope > label input[type=checkbox]') && line.querySelector(':scope > label span')!.textContent!.toLowerCase().includes(mark))
  .map(line => ({
    name: line.querySelector(':scope > label span')!.textContent!,
    amount: line.querySelector(':scope > label strong')?.textContent ?? '',
    place: line.querySelector<HTMLInputElement>(':scope > label input')!.checked ? 'Done' : line.closest('section')!.querySelector('h2')!.textContent!,
  }));

test('two household members use the menu of a shopping line', async ({ app, agent, screen, browser }) => {
  const sessionA = await A.signIn(await A.password(false));
  const sessionB = await B.signIn(await B.password(false));
  const token = sessionA.idToken;

  const documents = async (collection: string) => {
    const all: Document[] = [];
    let page = '';
    do {
      const { status, answer } = await A.call(`${DOCUMENTS}/${collection}?pageSize=300${page ? `&pageToken=${page}` : ''}`, { token });
      expect(status).toBe(200);
      all.push(...(answer.documents ?? []));
      page = answer.nextPageToken ?? '';
    } while (page);
    return all;
  };
  const mine = (document: Document) => (document.fields.name?.stringValue ?? '').toLowerCase().includes(MARK);
  /** Every document the list is made of, this run's apart. */
  const others = async () => {
    const kept: [string, string][] = [];
    for (const collection of [LIBRARY.shopping, LIBRARY.staples, LIBRARY.aisles, LIBRARY.aisleOrder]) {
      kept.push(...(await documents(collection)).filter(one => !mine(one)).map(one => [one.name, one.updateTime] as [string, string]));
    }
    return new Map(kept);
  };
  /** This run's items as the server holds them. */
  const items = async () => (await documents(LIBRARY.shopping)).filter(mine);
  /** The same, as a screen would say them. */
  const stored = async (): Promise<Shown[]> => {
    const memory = new Map((await documents(LIBRARY.aisles)).filter(mine).map(one => [one.fields.name.stringValue!, one.fields.aisle.stringValue!]));
    return order((await items()).map(one => {
      const text = (field: string) => one.fields[field]?.stringValue;
      return {
        name: text('name')!,
        amount: text('typed') ?? text('amount') ?? '',
        place: one.fields.done.booleanValue ? 'Done' : AISLE[memory.get(text('name')!.toLowerCase()) ?? text('aisle')!],
      };
    }));
  };

  const before = await others();
  expect((await items()).length, 'an earlier run left lines behind').toBe(0);
  console.log(`MENU other documents before: ${before.size}`);

  await app.open('/');
  const pageA = surfaceOf(engine)!.page();
  const health = JSON.parse(await A.signInPage(pageA, URL_OF_SITE, sessionA));
  console.log(`/api/health commit: ${health.commit}`);
  if (process.env.JULIA_GOALS_COMMIT) expect(health.commit).toBe(process.env.JULIA_GOALS_COMMIT);

  const engineB = web({ viewport: { width: 1440, height: 900 } });
  const hostB = await launch(engineB, { app: { url: URL_OF_SITE } });
  try {
    const second = await hostB.newSession();
    await second.app.open('/');
    const pageB = surfaceOf(engineB)!.page();
    await B.signInPage(pageB, URL_OF_SITE, sessionB);

    await app.open('/shopping');
    await second.app.open('/shopping');
    for (const page of [pageA, pageB]) {
      await page.getByRole('textbox', { name: 'Add an item' }).waitFor();
      await page.getByText('Opening the shopping list...').waitFor({ state: 'detached', timeout: 60_000 });
      // Gone at the end if the page was ever loaded again.
      await page.evaluate(() => {
        const held = window as unknown as { stayed: boolean; clicked: number[] };
        held.stayed = true;
        held.clicked = [];
        document.addEventListener('click', () => held.clicked.push(Date.now()), true);
      });
    }

    const seenBy = async (page: typeof pageA) => order(await page.evaluate(onScreen, MARK));
    const alerts = async (page: typeof pageA) => (await page.getByRole('alert').allInnerTexts()).filter(text => text.startsWith('Julia'));
    const line = (lines: Shown[], wanted: string) => lines.filter(one => one.name === wanted);

    /** When B's screen first shows the line as wanted: nothing (absent), or this amount and place. */
    const bSees = (wanted: string, as: Partial<Shown> | null) => {
      const seen = pageB.waitForFunction(({ mark, wanted, as }) => {
      const found = [...document.querySelectorAll('main li')].filter(li => li.querySelector(':scope > label span')?.textContent === wanted && wanted.toLowerCase().includes(mark));
      if (!as) return found.length ? null : Date.now();
      if (found.length !== 1) return null;
      const li = found[0];
      const amount = li.querySelector(':scope > label strong')?.textContent ?? '';
      const place = li.querySelector<HTMLInputElement>(':scope > label input')!.checked ? 'Done' : li.closest('section')!.querySelector('h2')!.textContent;
      return (as.amount === undefined || amount === as.amount) && (as.place === undefined || place === as.place) ? Date.now() : null;
    }, { mark: MARK, wanted, as }, { polling: 50, timeout: 180_000 }).then(handle => handle.jsonValue() as Promise<number>);
      // A goal that fails leaves this waiting; its browser closing must not end the run before the cleaning.
      seen.catch(() => {});
      return seen;
    };
    /** Seconds from A's last click before `at` to `at`. */
    const since = async (at: number) => {
      const clicked = await pageA.evaluate(() => (window as unknown as { clicked: number[] }).clicked);
      return ((at - Math.max(...clicked.filter(click => click <= at))) / 1000).toFixed(2);
    };

    const click = (page: typeof pageA, label: string) => page.locator(`button[aria-label="${label}"]`).click();
    const openChange = async (page: typeof pageA, of: string) => {
      await click(page, `Menu for ${of}`);
      await click(page, `Change name or amount of ${of}`);
    };
    const fill = (page: typeof pageA, label: 'Name' | 'Amount', value: string) => page.locator(`dialog[open] input[name="${label.toLowerCase()}"]`).fill(value);
    const save = (page: typeof pageA) => page.locator('dialog[open] button[type=submit]').click();

    // The lines, typed on A's screen; and one line of two recipe items, which only a recipe's add makes.
    const words = ['alpha', 'charlie', 'delta', 'foxtrot', 'india', 'kilo', 'lima'];
    for (const word of words) {
      await screen.getByRole('textbox', 'Add an item').fill(name(word));
      await screen.getByRole('button', 'Add').tap();
    }
    for (const part of ['a', 'b']) {
      const text = (stringValue: string) => ({ stringValue });
      const id = `${MARK}-pair-${part}`;
      const { status } = await A.call(`${DOCUMENTS}/${LIBRARY.shopping}?documentId=${id}`, { method: 'POST', token, body: { fields: {
        id: text(id), name: text(name('echo')), aisle: text('misc'), done: { booleanValue: false }, createdAt: text(new Date().toISOString()),
        recipeId: text(`invented-recipe-${part}`), recipe: text(`Invented Recipe ${part.toUpperCase()}`), amount: text('1 cup'), quantity: { integerValue: '1' }, unit: text('cup'),
      } } });
      expect(status).toBe(200);
    }
    await expect.poll(async () => (await seenBy(pageB)).length, { timeout: 60_000 }).toBe(words.length + 1);
    for (const page of [pageA, pageB]) await expect.poll(async () => line(await seenBy(page), name('echo'))).toEqual([{ name: name('echo'), amount: '2 cups', place: 'Miscellaneous' }]);

    // Sentence 1: every unticked line on the screen has its menu, counted.
    for (const [who, page] of [['A', pageA], ['B', pageB]] as const) {
      const count = await page.evaluate(() => {
        const lines = [...document.querySelectorAll('main section li')].filter(li => li.querySelector(':scope > label input[type=checkbox]'));
        const open = lines.filter(li => !li.querySelector<HTMLInputElement>(':scope > label input')!.checked);
        const has = (li: Element) => li.querySelectorAll(':scope > button[aria-label^="Menu for "]').length === 1;
        return { unticked: open.length, withMenu: open.filter(has).length, done: [...document.querySelectorAll('main details li button[aria-label^="Menu for "]')].length };
      });
      console.log(`MENU s1 ${who}: ${count.unticked} unticked lines, ${count.withMenu} with a menu; menus under Done: ${count.done}`);
      expect(count.withMenu).toBe(count.unticked);
      expect(count.unticked).toBeGreaterThanOrEqual(words.length + 1);
    }

    // Sentences 2 and 3: change name and amount, move, remove.
    let watch = bSees(name('bravo'), { amount: '3 jars' });
    await agent.act('Open the menu of the line {line}, choose to change its name or amount, set the name to {newName} and the amount to {amount}, then save.', {
      params: { line: name('alpha'), newName: name('bravo'), amount: '3 jars' },
    });
    console.log(`MENU s2 change: B saw it ${await since(await watch)}s after A's click`);
    await expect.poll(async () => line(await stored(), name('bravo'))).toEqual([{ name: name('bravo'), amount: '3 jars', place: 'Miscellaneous' }]);
    expect(line(await seenBy(pageB), name('alpha'))).toEqual([]);

    watch = bSees(name('bravo'), { place: 'Frozen Foods' });
    await agent.act('Open the menu of the line {line} and move it to the aisle {aisle}.', { params: { line: name('bravo'), aisle: 'Frozen Foods' } });
    console.log(`MENU s2 move: B saw it under Frozen Foods ${await since(await watch)}s after A's click`);
    await expect.poll(async () => line(await stored(), name('bravo'))).toEqual([{ name: name('bravo'), amount: '3 jars', place: 'Frozen Foods' }]);

    const removes = async (what: string, count: number) => {
      const untouched = (await items()).filter(one => one.fields.name.stringValue !== what).map(one => [one.name, one.updateTime]);
      const ticked = bSees(what, { place: 'Done' });
      const gone = bSees(what, null);
      await agent.act('Open the menu of the line {line} and remove it.', { params: { line: what } });
      console.log(`MENU s2 remove ${what}: B saw it ticked under Done ${await since(await ticked)}s and gone ${await since(await gone)}s after A's click`);
      await expect.poll(async () => (await items()).filter(one => one.fields.name.stringValue === what).length).toBe(0);
      expect((await items()).filter(one => one.fields.name.stringValue !== what).map(one => [one.name, one.updateTime])).toEqual(untouched);
      expect((await items()).length).toBe(count);
      expect(line(await seenBy(pageA), what)).toEqual([]);
    };
    await removes(name('bravo'), words.length - 1 + 2);
    // A line of two recipe items goes as the one line it is.
    await removes(name('echo'), words.length - 1);

    // Sentence 3: Undo within its five seconds.
    const undone = name('charlie');
    const ticked = bSees(undone, { place: 'Done' });
    await click(pageA, `Menu for ${undone}`);
    await click(pageA, `Remove ${undone}`);
    const removedAt = Date.now();
    await expect(screen.getByText(`Removed ${undone}`)).toBeVisible();
    const toTick = await since(await ticked);
    const back = bSees(undone, { place: 'Miscellaneous' });
    await click(pageA, `Undo removing ${undone}`);
    console.log(`MENU s3 undo: pressed ${((Date.now() - removedAt) / 1000).toFixed(2)}s after Remove; B saw the removal ${toTick}s and the line back ${await since(await back)}s after A's click`);
    await sleep(8_000);
    for (const page of [pageA, pageB]) expect(line(await seenBy(page), undone)).toEqual([{ name: undone, amount: '', place: 'Miscellaneous' }]);
    expect(line(await stored(), undone)).toEqual([{ name: undone, amount: '', place: 'Miscellaneous' }]);

    // Sentence 4: a tap still ticks.
    const tapped = bSees(name('delta'), { place: 'Done' });
    await agent.act('Tick off the line {line}.', { params: { line: name('delta') } });
    console.log(`MENU s4 tap: B saw it ticked ${await since(await tapped)}s after A's click`);
    // A check of the screen, which is also what lets the step be kept for a replay.
    await expect(browser.locator('main section li span').filter({ hasText: name('delta') })).toHaveCount(0);
    await expect.poll(async () => line(await stored(), name('delta'))).toEqual([{ name: name('delta'), amount: '', place: 'Done' }]);
    expect(line(await seenBy(pageA), name('delta'))[0].place).toBe('Done');

    /** Waits until both screens and the server say the same of this run's lines, twice running; says what that is. */
    const same = async (what: string, since: number) => {
      let last = '';
      for (;;) {
        const [a, b, held] = [await seenBy(pageA), await seenBy(pageB), await stored()];
        const now = JSON.stringify([a, b, held]);
        if (now === last && JSON.stringify(a) === JSON.stringify(held) && JSON.stringify(b) === JSON.stringify(held)) {
          console.log(`MENU ${what}: A, B and the server the same after ${((Date.now() - since) / 1000).toFixed(1)}s: ${JSON.stringify(held)}`);
          console.log(`MENU ${what}: alerts A ${JSON.stringify(await alerts(pageA))}, B ${JSON.stringify(await alerts(pageB))}`);
          return held;
        }
        if (Date.now() - since > 60_000) {
          console.log(`MENU ${what}: NOT the same after 60s: A ${JSON.stringify(a)} B ${JSON.stringify(b)} server ${JSON.stringify(held)}`);
          expect([a, b]).toEqual([held, held]);
        }
        last = now;
        await sleep(1_000);
      }
    };

    // Clash 1: both change the name of the same line at once.
    await openChange(pageA, name('foxtrot'));
    await openChange(pageB, name('foxtrot'));
    await fill(pageA, 'Name', name('golf'));
    await fill(pageB, 'Name', name('hotel'));
    let from = Date.now();
    await Promise.all([save(pageA), save(pageB)]);
    await sleep(3_000);
    const first = await same('clash both rename foxtrot (A golf, B hotel)', from);
    expect(first.filter(one => [name('foxtrot'), name('golf'), name('hotel')].includes(one.name)).length).toBe(1);

    // Clash 2: A changes a line while B removes it.
    await openChange(pageA, name('india'));
    await fill(pageA, 'Name', name('juliet'));
    await click(pageB, `Menu for ${name('india')}`);
    from = Date.now();
    await Promise.all([save(pageA), click(pageB, `Remove ${name('india')}`)]);
    await sleep(8_000);
    await same('clash A renames india to juliet while B removes it', from);

    // Clash 3: B is offline while A edits, and edits another line.
    await second.browser.setNetwork('offline');
    await openChange(pageA, name('kilo'));
    await fill(pageA, 'Amount', '4 tins');
    await save(pageA);
    await openChange(pageB, name('lima'));
    await fill(pageB, 'Amount', '5 bags');
    await save(pageB);
    await sleep(8_000);
    const apart = { A: await seenBy(pageA), B: await seenBy(pageB), server: await stored() };
    const amount = (lines: Shown[], word: string) => line(lines, name(word))[0]?.amount;
    for (const [who, lines] of Object.entries(apart)) console.log(`MENU offline, ${who} says: kilo "${amount(lines, 'kilo')}", lima "${amount(lines, 'lima')}"`);
    // B must really be apart, or what follows proves nothing.
    expect([amount(apart.B, 'kilo'), amount(apart.server, 'lima')], 'setNetwork did not take B offline').toEqual(['', '']);
    from = Date.now();
    await second.browser.setNetwork('online');
    const joined = await same('after B is back online', from);
    expect([amount(joined, 'kilo'), amount(joined, 'lima')]).toEqual(['4 tins', '5 bags']);

    for (const page of [pageA, pageB]) expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed), 'a page was loaded again').toBe(true);
  } finally {
    // B first, so that nothing it still holds is sent after the cleaning.
    await hostB.close();
    const admin = await accessToken();
    const made = [...await items(), ...(await documents(LIBRARY.aisles)).filter(mine)];
    for (const document of made) {
      const { status } = await A.call(`https://firestore.googleapis.com/v1/${document.name}`, { method: 'DELETE', token: admin });
      expect(status).toBe(200);
    }
    const after = await others();
    const changed = [...before].filter(([id, time]) => after.get(id) !== time).length;
    console.log(`MENU removed ${made.length} of this run's; of ${before.size} others, ${changed} changed or gone; ${after.size} now; ${(await items()).length} of this run's left`);
    expect([changed, after.size]).toEqual([0, before.size]);
  }
});
