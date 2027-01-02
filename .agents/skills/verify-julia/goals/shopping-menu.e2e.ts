// A shopping list line (JUL-536), seen by two screens of one household member with the list open. The
// first acts, by goals in plain words; the second is a browser of its own, and what it shows without a
// reload is read off its screen. Where two actions have to land together, or inside the five seconds of
// Undo, both are exact clicks. Documents are read from the server; no AI judges them.
//
// A line also shows its amount right after the name, and the recipe it came from, or "2 recipes". Two
// copies of real recipes (goals/real.ts) that share an ingredient are added by the app's own "Add to
// shopping list". Nothing of them is printed, and no failure says a value of theirs.
//
// Every line this types carries an invented word, and only those and the two copies' lines are changed.
// It fails if any other item, staple or aisle is not as it was.
import { expect, test } from 'e2e';
import { chromium } from 'playwright';

import { EMULATED, FIRESTORE_ORIGIN } from '../../../../lib/firebase-project.ts';
import { indexFor } from '../../../../lib/test-household.ts';
import { entryWrite } from '../../../../scripts/backup-format.ts';
import { testHousehold } from '../../../../scripts/smoke-household.ts';
import { testSite } from '../../../../scripts/test-session.ts';
import { LIBRARY, member } from './copy.ts';
import { signedIn } from './page.ts';
import { database, type Document } from './reads.ts';
import { real } from './real.ts';
import { CONFIG, DOCUMENTS } from './site.ts';
import { slowLine } from './slow.ts';

const { keepRecipe } = testHousehold(member.call, CONFIG.projectId);
// They share an ingredient the list adds together.
const COPIES = ['under-30-minutes-with-servings', 'two-measures-named-in-its-step'];

const MARK = 'vrelk';
const name = (word: string) => `Vrelk ${word}`;
const AISLE: Record<string, string> = { misc: 'Miscellaneous', frozen: 'Frozen Foods', produce: 'Produce' };

type Shown = { name: string; amount: string; place: string };

const sleep = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const order = (lines: Shown[]) => [...lines].sort((a, b) => a.name.localeCompare(b.name));

const LONG = name('ripe tomatoes, on the vine if you can get them');

/**
 * Where each of `lines` has its amount against its name, by the text as it lies on the screen and no
 * class name: on the line the name ends on, right after it. Runs in the page.
 */
const besideName = (lines: { name: string; amount: string }[]) => lines.map(({ name, amount }) => {
  for (const line of document.querySelectorAll('main li')) {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    const all = texts.map(text => text.data).join('');
    const from = all.indexOf(name);
    const at = from < 0 ? -1 : all.indexOf(amount, from + name.length);
    if (from !== 0 || at < 0) continue;
    /** Where one letter of the line lies. */
    const letter = (index: number) => {
      let left = index;
      for (const text of texts) {
        if (left < text.data.length) {
          const range = document.createRange();
          range.setStart(text, left);
          range.setEnd(text, left + 1);
          return range.getClientRects()[0];
        }
        left -= text.data.length;
      }
      throw new Error('past the end of the line');
    };
    const end = letter(name.length - 1), first = letter(at);
    const gap = first.left - end.right;
    const level = first.top < end.bottom - 4 && first.bottom > end.top + 4;
    return level && gap >= 0 && gap <= 24;
  }
  return false;
});

/** This run's lines as a screen shows them. Runs in the page. */
const onScreen = (mark: string) => [...document.querySelectorAll('main li')]
  .filter(line => line.querySelector(':scope > label input[type=checkbox]') && line.querySelector(':scope > label span')!.textContent!.toLowerCase().includes(mark))
  .map(line => ({
    name: line.querySelector(':scope > label span')!.textContent!,
    amount: line.querySelector(':scope > label strong')?.textContent ?? '',
    place: line.closest('details') ? 'Done' : line.closest('section')!.querySelector('h2')!.textContent!,
  }));

test('two screens of a household use the menu of a shopping line', async ({ app, agent, screen, browser }) => {
  // What the two browsers read of the list (about 800, below) and this run's own checks. Refused
  // here if that is more than the day has left for agents (scripts/doorway.ts).
  if (!EMULATED) await testSite.start(1_900);
  const session = await member.signIn(await member.password(false));
  const token = session.idToken;
  const copies = COPIES.map(real);
  const ids = copies.map(copy => copy.id);

  const db = database(member.call, DOCUMENTS, token);
  const documents = (collection: string) => db.query(collection);
  const mine = (document: Document) => (document.fields.name?.stringValue ?? '').toLowerCase().includes(MARK)
    || ids.includes(document.fields.recipeId?.stringValue ?? '');
  /** Every document the list is made of: this run's apart, counted, so that nothing asks for them again. */
  const others = async () => {
    const kept: [string, string][] = [];
    let left = 0;
    for (const collection of [LIBRARY.shopping, LIBRARY.staples, LIBRARY.aisles, LIBRARY.aisleOrder]) {
      for (const one of await documents(collection)) {
        if (mine(one)) left += 1;
        else kept.push([one.name, one.updateTime]);
      }
    }
    return { kept: new Map(kept), left };
  };
  /** This run's typed items as the server holds them. */
  const items = async () => (await documents(LIBRARY.shopping)).filter(one => (one.fields.name?.stringValue ?? '').toLowerCase().includes(MARK));
  /** The two copies' items. */
  const added = async () => (await documents(LIBRARY.shopping)).filter(one => ids.includes(one.fields.recipeId?.stringValue ?? ''));
  // A remembered aisle is kept by the name in small letters (lib/shopping/memory.ts).
  const remembered = async () => (await documents(LIBRARY.aisles)).filter(one => (one.fields.name?.stringValue ?? '').includes(MARK));
  // The items as `stored` last read them.
  let read: Document[] = [];
  /** The same, as a screen would say them: recipe items of one line are said once, their cups added up. */
  const stored = async (): Promise<Shown[]> => {
    const memory = new Map((await remembered()).map(one => [one.fields.name.stringValue!, one.fields.aisle.stringValue!]));
    const lines = new Map<string, Shown & { cups: number }>();
    read = await items();
    for (const one of read) {
      const text = (field: string) => one.fields[field]?.stringValue, recipe = text('recipeId');
      const place = one.fields.done.booleanValue ? 'Done' : AISLE[memory.get(text('name')!.toLowerCase()) ?? text('aisle')!];
      // An item that a save left out of the line keeps another key, and shows as a line too many.
      const key = recipe ? JSON.stringify([text('group'), text('name'), place, text('typed')]) : one.name;
      const cups = (lines.get(key)?.cups ?? 0) + Number(one.fields.quantity?.integerValue ?? 0);
      const amount = text('typed') ?? (recipe ? `${cups} cup${cups === 1 ? '' : 's'}` : text('amount') ?? '');
      lines.set(key, { name: text('name')!, amount, place, cups });
    }
    return order([...lines.values()].map(({ name, amount, place }) => ({ name, amount, place })));
  };

  // Only this line counts what the two browsers read. They open the shopping list and never the recipe
  // library: the list once, then a second look every 1.5 s for 32 s (lib/shopping/second-look.ts).
  if (!EMULATED) await testSite.appReads(3 * 400);
  const { kept: before, left } = await others();
  expect(left, 'an earlier run left lines behind').toBe(0);
  console.log(`MENU other documents before: ${before.size}`);

  const { page: pageA } = await signedIn(app, browser, session, '/recipes');
  const url = new URL(await browser.url()).origin;

  const hostB = await chromium.launch();
  try {
    for (const copy of copies) await keepRecipe(token, copy.document);
    for (const copy of copies) {
      await app.open(`/recipes/${copy.id}`);
      await pageA.locator('button', { hasText: 'Add to shopping list' }).click();
      await pageA.locator('dialog[open] button', { hasText: /^Add \d+ items?$/ }).click();
      await pageA.locator('[role=status]', { hasText: /items? added\./ }).waitFor();
    }

    const contextB = await hostB.newContext({ viewport: { width: 1440, height: 900 } });
    const pageB = await contextB.newPage();
    expect(JSON.parse(await member.signInPage(pageB, url, session)).commit).toBe(process.env.JULIA_GOALS_COMMIT);

    await app.open('/shopping');
    await pageB.goto(`${url}/shopping`);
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

    /** When B's screen first shows the line as wanted: nothing (absent), or this amount and place. */
    const bSees = (wanted: string, as: Partial<Shown> | null) => {
      const seen = pageB.waitForFunction(({ mark, wanted, as }) => {
        const found = [...document.querySelectorAll('main li')].filter(li => li.querySelector(':scope > label span')?.textContent === wanted && wanted.toLowerCase().includes(mark));
        if (!as) return found.length ? null : Date.now();
        if (found.length !== 1) return null;
        const li = found[0];
        const amount = li.querySelector(':scope > label strong')?.textContent ?? '';
        const place = li.closest('details') ? 'Done' : li.closest('section')!.querySelector('h2')!.textContent;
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

    /** The same, with a SLOW line where it is late. Not for a removed line's going, which waits out its Undo. */
    const took = async (step: string, at: number) => {
      const seconds = await since(at);
      const slow = slowLine(step, Number(seconds));
      if (slow) console.log(slow);
      return seconds;
    };

    const click = (page: typeof pageA, label: string) => page.locator(`button[aria-label="${label}"]`).click();
    const openChange = async (page: typeof pageA, of: string) => {
      await click(page, `Menu for ${of}`);
      await click(page, `Change name or amount of ${of}`);
    };
    const fill = (page: typeof pageA, label: 'Name' | 'Amount', value: string) => page.locator(`dialog[open] input[name="${label.toLowerCase()}"]`).fill(value);
    const save = (page: typeof pageA) => page.locator('dialog[open] button[type=submit]').click();

    /**
     * Waits until both screens and the server say the same of this run's lines, twice running, and
     * where `wanted` is given, exactly that; says what it is.
     */
    const same = async (what: string, since: number, wanted?: Shown[]) => {
      const expected = wanted && JSON.stringify(order(wanted));
      let last = '';
      for (;;) {
        const [a, b] = [await seenBy(pageA), await seenBy(pageB)];
        const now = JSON.stringify([a, b]);
        // The server is asked only once the two screens have agreed twice running.
        const late = Date.now() - since > 60_000;
        const held = late || (now === last && JSON.stringify(a) === JSON.stringify(b) && (!expected || JSON.stringify(a) === expected)) ? await stored() : undefined;
        if (held && JSON.stringify(a) === JSON.stringify(held) && JSON.stringify(b) === JSON.stringify(held) && (!expected || JSON.stringify(a) === expected)) {
          console.log(`MENU ${what}: A, B and the server the same after ${((Date.now() - since) / 1000).toFixed(1)}s: ${JSON.stringify(held)}`);
          console.log(`MENU ${what}: alerts A ${JSON.stringify(await alerts(pageA))}, B ${JSON.stringify(await alerts(pageB))}`);
          return held;
        }
        if (late) {
          const all = wanted ? order(wanted) : held;
          expect([a, b, held], `${what}: not the same after 60s`).toEqual([all, all, all]);
        }
        last = now;
        await sleep(1_000);
      }
    };

    /** What this run's lines should be. Every action changes it, and then all three have to say it. */
    let want: Shown[] = [];
    const check = (what: string) => same(what, Date.now(), want);
    const becomes = (of: string, now: Partial<Shown>) => { want = want.map(one => one.name === of ? { ...one, ...now } : one); };
    /** One field of a line's menu saved, the other left as it was. */
    const saves = async (of: string, label: 'Name' | 'Amount', value: string) => {
      await openChange(pageA, of);
      await fill(pageA, label, value);
      await save(pageA);
      becomes(of, label === 'Name' ? { name: value } : { amount: value });
      await check(`${label.toLowerCase()} of ${of} saved`);
    };

    // The lines, typed on A's screen; and one line of two recipe items, which only a recipe's add makes.
    const words = ['alpha', 'charlie', 'delta', 'foxtrot', 'india', 'kilo', 'lima', 'papa', LONG.slice('Vrelk '.length)];
    for (const word of words) {
      await screen.getByRole('textbox', 'Add an item').fill(name(word));
      await screen.getByRole('button', 'Add').tap();
    }
    for (const part of ['a', 'b']) {
      const text = (stringValue: string) => ({ stringValue });
      const id = `${MARK}-pair-${part}`;
      const { status } = await member.call(`${DOCUMENTS}/${LIBRARY.shopping}?documentId=${id}`, { method: 'POST', token, body: { fields: {
        id: text(id), name: text(name('echo')), aisle: text('misc'), done: { booleanValue: false }, createdAt: text(new Date().toISOString()),
        recipeId: text(`invented-recipe-${part}`), recipe: text(`Invented Recipe ${part.toUpperCase()}`), amount: text('1 cup'), quantity: { integerValue: '1' }, unit: text('cup'),
      } } });
      expect(status).toBe(200);
    }
    want = [...words.map(word => ({ name: name(word), amount: '', place: name(word) === LONG ? 'Produce' : 'Miscellaneous' })), { name: name('echo'), amount: '2 cups', place: 'Miscellaneous' }];
    await check('lines added');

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

    // Sentences 5 and 6, on a typed line with a long name and on lines of the two copies.
    await saves(LONG, 'Amount', '2 lb');
    const stock = (await added()).map(one => ({ id: one.fields.recipeId.stringValue, name: one.fields.name.stringValue!, amount: one.fields.amount?.stringValue ?? '' }));
    const shown = await pageA.locator('main section li > label > span').allTextContents();
    const itemsNamed = (line: string) => stock.filter(item => item.name === line);
    const named = shown.filter(line => itemsNamed(line).length && itemsNamed(line).every(item => item.amount));
    const one = named.find(line => itemsNamed(line).length === 1);
    const two = named.find(line => new Set(itemsNamed(line).map(item => item.id)).size === 2);
    expect([Boolean(one), Boolean(two)], 'the copies put no line of one recipe, or none of two').toEqual([true, true]);
    const row = (line: string) => pageA.locator('main section li').filter({ has: pageA.getByRole('button', { name: `Menu for ${line}`, exact: true }) });
    const amountOf = (line: string) => row(line).locator('label strong').textContent().then(text => text ?? '');
    const measured = [{ name: LONG, amount: '2 lb' }, { name: one!, amount: await amountOf(one!) }, { name: two!, amount: await amountOf(two!) }];
    const five: boolean[] = [];
    for (const width of [360, 1280]) {
      await pageA.setViewportSize({ width, height: 900 });
      const beside = await pageA.evaluate(besideName, measured);
      console.log(`LINE s5 at ${width}px, amount right after the name (long typed line, one recipe, two): ${beside.join(' ')}`);
      five.push(...beside);
    }
    // A combined amount behind a name that wraps on a phone starts on the line where the name ends.
    await pageA.setViewportSize({ width: 1440, height: 900 });
    await saves(LONG, 'Amount', '1 cup + 2 tablespoons');
    for (const width of [360, 1280]) {
      await pageA.setViewportSize({ width, height: 900 });
      const wraps = await pageA.locator('main section li > label > span', { hasText: LONG }).evaluate(span => span.getClientRects().length > 1);
      const beside = await pageA.evaluate(besideName, [{ name: LONG, amount: '1 cup + 2 tablespoons' }]);
      console.log(`LINE s5 at ${width}px, combined amount right after the long name: ${beside.join(' ')}; the name wraps: ${wraps}`);
      five.push(...beside, width !== 360 || wraps);
    }
    await pageA.setViewportSize({ width: 1440, height: 900 });

    const titled = (id: string) => copies.find(copy => copy.id === id)!.title;
    const text = (locator: ReturnType<typeof row>) => locator.allInnerTexts().then(all => all.map(found => found.trim()));
    const oneShows = (await text(row(one!))).join('').includes(titled(itemsNamed(one!)[0].id)) && await row(one!).getByRole('button').count() === 1;
    const button = row(two!).getByRole('button', { name: `Recipes for ${two}` });
    const says = (await text(button)).join('') === '2 recipes';
    await button.click();
    const listed = (await text(row(two!).locator('ul li'))).sort();
    const both = JSON.stringify(listed) === JSON.stringify(itemsNamed(two!).map(item => `${titled(item.id)}: ${item.amount}`).sort());
    await button.click();
    console.log(`LINE s6: one recipe named and no button ${oneShows}; says "2 recipes" ${says}; a tap shows both with their amounts ${both}`);
    expect({ five: five.every(Boolean), six: [oneShows, says, both] }, 'sentences 5 and 6').toEqual({ five: true, six: [true, true, true] });

    // By finger on a phone: the menu, "2 recipes", the name beside it, and a swipe.
    const contextP = await hostB.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    const phone = await contextP.newPage();
    expect(JSON.parse(await member.signInPage(phone, url, session)).commit).toBe(process.env.JULIA_GOALS_COMMIT);
    await phone.goto(`${url}/shopping`);
    const lineOf = (line: string) => phone.locator(`main section li:has(> label > span:text-is("${line}"))`);
    const ticks = async (line: string) => { await sleep(700); return lineOf(line).locator('input[type=checkbox]').isChecked(); };
    await lineOf(two!).getByRole('button', { name: `Menu for ${two}`, exact: true }).tap();
    await phone.locator('dialog[open] button', { hasText: 'Cancel' }).tap();
    const menuLeft = !(await ticks(two!));
    const recipes = lineOf(two!).getByRole('button', { name: `Recipes for ${two}` });
    await recipes.tap();
    const countLeft = !(await ticks(two!)) && await recipes.getAttribute('aria-expanded') === 'true';
    await recipes.tap();
    // The lower part of the name, right above "2 recipes".
    await recipes.scrollIntoViewIfNeeded();
    const nameBox = (await lineOf(two!).locator(':scope > label > span').boundingBox())!;
    const under = (await recipes.boundingBox())!;
    await phone.touchscreen.tap(under.x + 20, nameBox.y + nameBox.height - 4);
    const nameTicks = await ticks(two!);
    if (nameTicks) await phone.getByRole('button', { name: `Undo ticking ${two}` }).tap();
    console.log(`LINE phone: after the menu unticked ${menuLeft}; after "2 recipes" unticked and open ${countLeft}; a tap on the name above it ticks ${nameTicks}`);
    expect([menuLeft, countLeft, nameTicks], 'taps by finger').toEqual([true, true, true]);

    const swiped = lineOf(name('papa')).locator(':scope > label');
    // Mid-screen, clear of the bar of links at the foot.
    await swiped.evaluate(label => label.scrollIntoView({ block: 'center' }));
    const on = (await swiped.boundingBox())!;
    const finger = await contextP.newCDPSession(phone);
    const at = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: on.y + on.height / 2 }] });
    await at('touchStart', on.x + on.width - 20);
    // At a finger's pace. Sent all at once it is a fling, and Chrome takes the next tap to stop it.
    for (const moved of [20, 50, 80, 110, 140]) {
      await sleep(40);
      await at('touchMove', on.x + on.width - 20 - moved);
    }
    await at('touchEnd');
    await phone.locator('dialog[open] button', { hasText: 'Frozen Foods' }).tap();
    becomes(name('papa'), { place: 'Frozen Foods' });
    await check('swiped by finger to Frozen Foods');
    console.log(`LINE phone: a swipe by finger moved the line, unticked ${!(await ticks(name('papa')))}`);
    await contextP.close();

    // Sentences 2 and 3: change name and amount, move, rename, remove.
    let watch = bSees(name('bravo'), { amount: '3 jars' });
    await agent.act('Open the menu of the line {line}, choose to change its name or amount, set the name to {newName} and the amount to {amount}, then save.', {
      params: { line: name('alpha'), newName: name('bravo'), amount: '3 jars' },
    });
    console.log(`MENU s2 change: B saw it ${await took('change of name and amount', await watch)}s after A's click`);
    becomes(name('alpha'), { name: name('bravo'), amount: '3 jars' });
    await check('name and amount changed');

    watch = bSees(name('bravo'), { place: 'Frozen Foods' });
    await agent.act('Open the menu of the line {line} and move it to the aisle {aisle}.', { params: { line: name('bravo'), aisle: 'Frozen Foods' } });
    console.log(`MENU s2 move: B saw it under Frozen Foods ${await took('move to another aisle', await watch)}s after A's click`);
    becomes(name('bravo'), { place: 'Frozen Foods' });
    await check('moved');
    // A line that was moved stays where it was put under its new name.
    await saves(name('bravo'), 'Name', name('november'));

    const removes = async (what: string) => {
      const ticked = bSees(what, { place: 'Done' });
      const gone = bSees(what, null);
      await agent.act('Open the menu of the line {line} and remove it.', { params: { line: what } });
      console.log(`MENU s2 remove ${what}: B saw it ticked under Done ${await took(`remove ${what}`, await ticked)}s and gone ${await since(await gone)}s after A's click`);
      want = want.filter(one => one.name !== what);
      await check(`removed ${what}`);
    };
    await removes(name('november'));

    // A line of two recipe items is changed and goes as the one line it is.
    await saves(name('echo'), 'Name', name('mike'));
    await saves(name('mike'), 'Amount', '5 mugs');
    expect(read.flatMap(one => one.fields.recipeId?.stringValue ?? []).sort()).toEqual(['invented-recipe-a', 'invented-recipe-b']);
    await removes(name('mike'));

    // Sentence 3: Undo, about three seconds into its five.
    const undone = name('charlie');
    const ticked = bSees(undone, { place: 'Done' });
    await click(pageA, `Menu for ${undone}`);
    await click(pageA, `Remove ${undone}`);
    const removedAt = Date.now();
    await expect(screen.getByText(`Removed ${undone}`)).toBeVisible();
    const toTick = await took('removal before Undo', await ticked);
    const back = bSees(undone, { place: 'Miscellaneous' });
    await sleep(Math.max(0, removedAt + 3_000 - Date.now()));
    const pressed = ((Date.now() - removedAt) / 1000).toFixed(2);
    await click(pageA, `Undo removing ${undone}`);
    console.log(`MENU s3 undo: pressed ${pressed}s after Remove; B saw the removal ${toTick}s and the line back ${await took('Undo', await back)}s after A's click`);
    // Past the five seconds, so that a removal Undo did not stop would show.
    await sleep(8_000);
    await check('undone');

    // Sentence 4: a tap on the words of a line still ticks.
    const tapped = bSees(name('delta'), { place: 'Done' });
    await pageA.locator('main section li > label span').filter({ hasText: name('delta') }).click();
    console.log(`MENU s4 tap: B saw it ticked ${await took('tap', await tapped)}s after A's click`);
    becomes(name('delta'), { place: 'Done' });
    await check('ticked');

    // Clash 1: both change the name of the same line at once.
    await openChange(pageA, name('foxtrot'));
    await openChange(pageB, name('foxtrot'));
    await fill(pageA, 'Name', name('golf'));
    await fill(pageB, 'Name', name('hotel'));
    let from = Date.now();
    await Promise.all([save(pageA), save(pageB)]);
    await sleep(3_000);
    const first = await same('clash both rename foxtrot (A golf, B hotel)', from);
    const apartFrom = (lines: Shown[], ...of: string[]) => lines.filter(one => !of.map(name).includes(one.name));
    expect([first.length, apartFrom(first, 'foxtrot', 'golf', 'hotel')]).toEqual([want.length, apartFrom(order(want), 'foxtrot')]);
    want = first;

    // Clash 2: A changes a line while B removes it.
    await openChange(pageA, name('india'));
    await fill(pageA, 'Name', name('juliet'));
    await click(pageB, `Menu for ${name('india')}`);
    from = Date.now();
    await Promise.all([save(pageA), click(pageB, `Remove ${name('india')}`)]);
    await sleep(8_000);
    const raced = await same('clash A renames india to juliet while B removes it', from);
    expect(apartFrom(raced, 'india', 'juliet')).toEqual(apartFrom(order(want), 'india'));
    want = raced;

    // Clash 3: B is offline while A edits, and edits another line.
    await contextB.setOffline(true);
    await openChange(pageA, name('kilo'));
    await fill(pageA, 'Amount', '4 tins');
    await save(pageA);
    await openChange(pageB, name('lima'));
    await fill(pageB, 'Amount', '5 bags');
    await save(pageB);
    await sleep(8_000);
    // B must really be apart, or what follows proves nothing.
    const amount = (lines: Shown[], word: string) => lines.find(one => one.name === name(word))?.amount;
    expect([amount(await seenBy(pageB), 'kilo'), amount(await stored(), 'lima')], 'B did not go offline').toEqual(['', '']);
    from = Date.now();
    await contextB.setOffline(false);
    becomes(name('kilo'), { amount: '4 tins' });
    becomes(name('lima'), { amount: '5 bags' });
    await same('after B is back online', from, want);

    for (const page of [pageA, pageB]) expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed), 'a page was loaded again').toBe(true);
  } finally {
    // B first, so that nothing it still holds is sent after the cleaning.
    await hostB.close();
    // Never refused for reads: this run's lines are taken away again whatever the count.
    await testSite.cleaningUp(async () => {
      const made = [...await items(), ...await added(), ...await remembered()];
      for (const document of made) {
        const { status } = await member.call(`${FIRESTORE_ORIGIN}/v1/${document.name}`, { method: 'DELETE', token });
        expect(status).toBe(200);
      }
      // Each copy and its index entry in one commit, as the app deletes (lib/recipe-index.ts).
      for (const id of ids) {
        const { status } = await member.call(`${DOCUMENTS}:commit`, { method: 'POST', token, body: { writes: [
          { delete: `projects/${CONFIG.projectId}/databases/(default)/documents/${LIBRARY.recipes}/${id}` },
          entryWrite(CONFIG.projectId, indexFor(LIBRARY.recipes), [id], { gone: true }),
        ] } });
        expect(status).toBe(200);
      }
      const { kept: after, left } = await others();
      const changed = [...before].filter(([id, time]) => after.get(id) !== time).length;
      console.log(`MENU removed ${made.length} of this run's; of ${before.size} others, ${changed} changed or gone; ${after.size} now; ${left} of this run's left`);
      console.log(`READS this test made: ${db.reads()}; each of the two browsers also reads the list once and what changes on it`);
      expect([changed, after.size]).toEqual([0, before.size]);
    });
  }
});
