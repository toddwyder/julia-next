import { readFileSync, writeFileSync } from 'node:fs';

import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { MARKS } from '../../../../../lib/shopping/fresh-list.ts';
import { KATINA, RULES, TODD, firestoreDocuments, firestoreOrigin, openSignInPopup, publishRules, recordRecipeEvents, reloadOf, reloadOnceKept, resetHousehold, signIn, signOut } from './household';

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const PHONE = { width: 390, height: 844 };

test.beforeEach(async () => {
  await resetHousehold();
});

type Stored = { name: string; aisle: string; done: boolean };

/** The list as the household's database holds it, by name. */
async function stored(): Promise<Stored[]> {
  const response = await fetch(`${firestoreDocuments()}/shopping?pageSize=100`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  const documents = (await response.json()).documents ?? [];
  return documents
    .map(({ fields }) => ({ name: fields.name.stringValue, aisle: fields.aisle.stringValue, done: fields.done.booleanValue }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Writes as the other phone would, past the rules. */
async function otherPhone(id: string, name: string, done = false, createdAt = '2026-12-28T00:00:00.000Z') {
  const fields = {
    id: { stringValue: id }, name: { stringValue: name }, aisle: { stringValue: 'bakery' },
    done: { booleanValue: done }, createdAt: { stringValue: createdAt },
  };
  const response = await fetch(`${firestoreDocuments()}/shopping/${id}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

async function open(app, browser, screen) {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  await app.open('/shopping');
  await expect(screen.getByLabel('Add an item')).toBeVisible();
}

const add = async (screen, name: string) => {
  await screen.getByLabel('Add an item').fill(name);
  await screen.getByRole('button', { name: 'Add', exact: true }).click();
};
const box = (screen, name: string) => screen.getByRole('checkbox', { name });
const boxes = browser => browser.locator('main input[type="checkbox"]');
const undoButtons = screen => screen.getByRole('button', { name: /^Undo ticking/ });
const doneSummary = browser => browser.locator('main details summary');

test('an added item lands in the household library, under its aisle, and the field is ready for the next', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await expect(screen.getByText('Nothing on the list yet.')).toBeVisible();
  const field = screen.getByLabel('Add an item');
  await field.fill('  Milk  ');
  await field.press('Enter');
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await add(screen, 'Bananas');
  await expect(field).toBeFocused();
  await field.fill('   ');
  await field.press('Enter');
  await expect(boxes(browser)).toHaveCount(2);
  expect(await browser.evaluate(() => [...document.querySelectorAll('main section h2')].map(h => h.textContent))).toEqual(['Produce', 'Dairy & Eggs']);
  await expect.poll(stored).toEqual([{ name: 'Bananas', aisle: 'produce', done: false }, { name: 'Milk', aisle: 'dairy', done: false }]);
  await app.screenshot('shopping-list-phone');
});

test('a tick is written at once, each can be undone, and later un-ticked from the done list', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  for (const name of ['Milk', 'Bananas']) await add(screen, name);
  await box(screen, 'Milk').click();
  await box(screen, 'Bananas').click();
  await expect(undoButtons(screen)).toHaveCount(2);
  // Already stored as done while Undo is still offered.
  await expect.poll(async () => (await stored()).map(item => item.done), { timeout: 2000 }).toEqual([true, true]);
  await app.screenshot('shopping-undo-phone');
  await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
  await expect(box(screen, 'Milk')).not.toBeChecked();
  await expect(undoButtons(screen)).toHaveCount(0);
  await expect(doneSummary(browser)).toHaveText('Done (1)');
  await doneSummary(browser).click();
  await box(screen, 'Bananas').click();
  await expect(box(screen, 'Bananas')).not.toBeChecked();
  await expect(browser.locator('main details')).toHaveCount(0);
  await expect.poll(async () => (await stored()).map(item => item.done)).toEqual([false, false]);
});

test('clear completed asks first, and then removes only what is ticked', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  for (const name of ['Milk', 'Bananas']) await add(screen, name);
  await expect(screen.getByRole('button', { name: 'Clear completed' })).toHaveCount(0);
  await box(screen, 'Milk').click();
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await expect(browser.locator('dialog[open]')).toContainText('1 ticked item will be removed');
  await app.screenshot('shopping-clear-phone');
  await screen.getByRole('button', { name: 'Cancel' }).press('Escape');
  await expect(browser.locator('dialog[open]')).toHaveCount(0);
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await screen.getByRole('button', { name: 'Cancel' }).click();
  await expect(browser.locator('dialog[open]')).toHaveCount(0);
  await expect.poll(async () => (await stored()).length).toBe(2);

  await browser.setViewport({ width: 1100, height: 800 });
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await app.screenshot('shopping-clear-wide');
  await screen.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(boxes(browser)).toHaveCount(1);
  await expect.poll(stored).toEqual([{ name: 'Bananas', aisle: 'produce', done: false }]);
  await app.screenshot('shopping-list-wide');
});

test("the other phone's changes appear without a reload, and its ticks ask for no Undo", { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await otherPhone('theirs', 'Bagels');
  await expect(box(screen, 'Bagels')).toBeVisible();
  await otherPhone('theirs', 'Bagels', true);
  await expect(doneSummary(browser)).toHaveText('Done (1)');
  await expect(undoButtons(screen)).toHaveCount(0);
});

test('with no signal, adding and ticking still work, and reach the household once it returns', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);

  await browser.setNetwork('offline');
  await expect(screen.getByText('No signal; changes will sync')).toBeVisible();
  await add(screen, 'Bananas');
  await box(screen, 'Milk').click();
  await expect(box(screen, 'Milk')).toBeChecked();
  await expect(box(screen, 'Bananas')).toBeVisible();
  await app.screenshot('shopping-offline-phone');
  expect(await stored()).toEqual([{ name: 'Milk', aisle: 'dairy', done: false }]);

  await browser.setNetwork('online');
  await expect.poll(stored, { timeout: 60_000 }).toEqual([{ name: 'Bananas', aisle: 'produce', done: false }, { name: 'Milk', aisle: 'dairy', done: true }]);
  await expect(screen.getByText('No signal; changes will sync')).toHaveCount(0);
});

test('ticking with no signal an item the other phone has cleared reports no problem', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await add(screen, 'Bananas');
  await expect.poll(async () => (await stored()).length).toBe(2);

  await browser.setNetwork('offline');
  await box(screen, 'Milk').click();
  const response = await fetch(`${firestoreDocuments()}/shopping?pageSize=100`, { headers: OWNER });
  const milk = (await response.json()).documents.find(({ fields }) => fields.name.stringValue === 'Milk');
  await fetch(`${firestoreOrigin()}/v1/${milk.name}`, { method: 'DELETE', headers: OWNER });

  await browser.setNetwork('online');
  await expect(box(screen, 'Milk')).toHaveCount(0, { timeout: 60_000 });
  // The refusal follows the list's own update by a moment; give it time to be shown.
  await browser.evaluate(() => new Promise(resolve => setTimeout(resolve, 3000)));
  await expect(screen.getByRole('alert').filter({ hasText: 'could not save' })).toHaveCount(0);
});

/** Waits until the service worker holds the page and everything it is built from. */
const keptForOffline = browser => expect.poll(() => browser.evaluate(async () => {
  const wanted = ['/shopping', ...[...document.querySelectorAll('script[src]')].map(script => (script as HTMLScriptElement).src),
    ...[...document.querySelectorAll('link[rel="stylesheet"]')].map(link => (link as HTMLLinkElement).href)];
  const held = await Promise.all(wanted.map(address => caches.match(address, { ignoreVary: true })));
  return Boolean(navigator.serviceWorker.controller) && wanted.filter((_, at) => !held[at]).length === 0;
}), { timeout: 60_000 }).toBe(true);

test('after one visit the list opens with no signal, and what was done there still arrives', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await keptForOffline(browser);

  await browser.setNetwork('offline');
  await browser.reload();
  await expect(box(screen, 'Milk')).toBeVisible({ timeout: 60_000 });
  await add(screen, 'Bananas');
  await box(screen, 'Milk').click();
  // Closed again before any signal: the queued writes are on the device.
  await reloadOnceKept(browser);
  await expect(box(screen, 'Bananas')).toBeVisible({ timeout: 60_000 });
  await expect(doneSummary(browser)).toHaveText('Done (1)');
  await app.screenshot('shopping-reloaded-offline');

  // The installed app starts at "/", and the list is one tap from there.
  await app.open('/');
  await screen.getByRole('link', { name: 'Shopping List' }).click();
  await expect(box(screen, 'Bananas')).toBeVisible({ timeout: 60_000 });

  await browser.setNetwork('online');
  await expect.poll(stored, { timeout: 60_000 }).toEqual([{ name: 'Bananas', aisle: 'produce', done: false }, { name: 'Milk', aisle: 'dairy', done: true }]);
});

test('signing out leaves no list on the screen, with or without a reload', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await signOut(browser);
  await expect(screen.getByLabel('Add an item')).toHaveCount(0);
  await browser.reload();
  await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(box(screen, 'Milk')).toHaveCount(0);
});

/** The other phone clears an item. */
async function otherPhoneClears(name: string) {
  const response = await fetch(`${firestoreDocuments()}/shopping?pageSize=100`, { headers: OWNER });
  const found = (await response.json()).documents.find(({ fields }) => fields.name.stringValue === name);
  const deleted = await fetch(`${firestoreOrigin()}/v1/${found.name}`, { method: 'DELETE', headers: OWNER });
  if (!deleted.ok) throw new Error(`Firestore answered ${deleted.status}`);
}

/** Takes Todd off the household list, which only the Firebase console can do. */
async function removeTodd() {
  const body = { fields: { emails: { arrayValue: { values: [{ stringValue: KATINA }] } } } };
  const response = await fetch(`${firestoreDocuments()}/household/members`, { method: 'PATCH', headers: OWNER, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

/** Whether any database this browser holds still contains the text. */
const phoneHolds = (browser, text: string) => browser.evaluate(async wanted => {
  const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  for (const { name } of await indexedDB.databases()) {
    if (!name?.startsWith('firestore/')) continue;
    const database = await done(indexedDB.open(name));
    for (const store of database.objectStoreNames) {
      const records = await done(database.transaction(store).objectStore(store).getAll());
      if (JSON.stringify(records).includes(wanted)) {
        database.close();
        return true;
      }
    }
    database.close();
  }
  return false;
}, text);
/** Whose membership this phone still trusts before the server answers. */
const trustedMember = browser => browser.evaluate(() => localStorage.getItem('julia.household-member.v1'));
const signOutButton = screen => screen.getByRole('button', { name: 'Sign out', exact: true });

test('after sign-out, someone since removed cannot reopen the list from what the phone kept', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  expect(await phoneHolds(browser, 'Milk')).toBe(true);
  expect(await trustedMember(browser)).not.toBeNull();
  await signOut(browser);
  expect(await phoneHolds(browser, 'Milk')).toBe(false);
  // Left behind, this would let the next copy of the list open before the server has answered.
  expect(await trustedMember(browser)).toBeNull();

  await removeTodd();
  // Signing in works, and the household database does not answer yet.
  const database = new RegExp(`^${firestoreOrigin().replaceAll('.', '\\.')}`);
  await browser.route(database, route => route.abort());
  await openSignInPopup(browser);
  await browser.locator('#email-input').fill(TODD);
  await browser.locator('#sign-in').tap();
  // Long enough for Firestore to give up on the server and fall back to what the device holds.
  await new Promise(resolve => setTimeout(resolve, 20_000));
  await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0);
  await expect(box(screen, 'Milk')).toHaveCount(0);
  await expect(screen.getByLabel('Add an item')).toHaveCount(0);
});

test('a member removed while signed in is turned away, and the phone lets go of its copy', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);

  // The open list hears of it and the app reloads itself; a reload from here would race that one.
  const reloaded = await reloadOf(browser);
  await removeTodd();
  await reloaded();
  await expect(screen.getByRole('alert').filter({ hasText: `${TODD} is not part of this household.` })).toBeVisible();
  await expect(box(screen, 'Milk')).toHaveCount(0);
  await expect.poll(() => phoneHolds(browser, 'Milk')).toBe(false);
  expect(await trustedMember(browser)).toBeNull();
});

test('Undo puts back an item the other phone cleared in the meantime', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await box(screen, 'Milk').click();
  await expect.poll(async () => (await stored())[0].done).toBe(true);
  await otherPhoneClears('Milk');
  await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
  await expect(box(screen, 'Milk')).not.toBeChecked();
  await expect.poll(stored).toEqual([{ name: 'Milk', aisle: 'dairy', done: false }]);
});

test('Undo with no signal puts back an item the other phone cleared, even after a reload', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await keptForOffline(browser);

  await browser.setNetwork('offline');
  await box(screen, 'Milk').click();
  await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
  await otherPhoneClears('Milk');
  await reloadOnceKept(browser);
  await expect(box(screen, 'Milk')).toBeVisible({ timeout: 60_000 });

  await browser.setNetwork('online');
  await expect.poll(stored, { timeout: 60_000 }).toEqual([{ name: 'Milk', aisle: 'dairy', done: false }]);
  await expect(box(screen, 'Milk')).toBeVisible();
});

test('signing out with changes not yet sent warns, and can be cancelled or waited out', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);

  await browser.setNetwork('offline');
  await add(screen, 'Bananas');
  await signOutButton(screen).click();
  await expect(browser.locator('dialog[open]')).toContainText('Changes not sent yet');
  await app.screenshot('shopping-sign-out-warning');
  await screen.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(browser.locator('dialog[open]')).toHaveCount(0);
  await expect(box(screen, 'Bananas')).toBeVisible();

  await signOutButton(screen).click();
  await expect(browser.locator('dialog[open]')).toContainText('Changes not sent yet');
  await browser.setNetwork('online');
  await expect(browser.locator('dialog[open]')).toContainText('Everything has been sent', { timeout: 60_000 });
  await expect.poll(async () => (await stored()).length).toBe(2);
  await browser.locator('dialog[open] button:text-is("Sign out")').click();
  await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
});

test('Sign out and lose them signs out, and what was not sent never arrives', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await keptForOffline(browser);

  await browser.setNetwork('offline');
  await add(screen, 'Bananas');
  await signOutButton(screen).click();
  await screen.getByRole('button', { name: 'Sign out and lose them' }).click();
  await expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 60_000 });
  expect(await phoneHolds(browser, 'Bananas')).toBe(false);
  expect(await trustedMember(browser)).toBeNull();

  await browser.setNetwork('online');
  await signIn(browser, TODD);
  await app.open('/shopping');
  await expect(box(screen, 'Milk')).toBeVisible();
  await expect(box(screen, 'Bananas')).toHaveCount(0);
  expect((await stored()).map(item => item.name)).toEqual(['Milk']);
});

const headings = browser => browser.evaluate(() => [...document.querySelectorAll('main section h2')].map(heading => heading.textContent));
/** Drags a pointer of one kind leftwards across the row that names the item. */
const swipe = (browser, name: string, pointerType = 'touch') => browser.evaluate(({ name, pointerType }) => {
  const row = [...document.querySelectorAll('main section label')].find(label => label.querySelector('span').textContent === name);
  const at = (type: string, clientX: number) => row.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, isPrimary: true, pointerId: 7, clientX, clientY: 100 }));
  at('pointerdown', 300);
  at('pointermove', 200);
  at('pointerup', 200);
}, { name, pointerType });

/** The corrections the household's database holds. */
async function corrections() {
  const response = await fetch(`${firestoreDocuments()}/aisles?pageSize=100`, { headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  return ((await response.json()).documents ?? []).map(({ fields }) => ({ name: fields.name.stringValue, aisle: fields.aisle.stringValue }));
}

test('swiping an item with a finger moves it to the aisle picked, and the same item lands there next time', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await add(screen, 'Gizmo');
  await expect.poll(() => headings(browser)).toEqual(['Miscellaneous']);
  await swipe(browser, 'Gizmo', 'mouse');
  await expect(browser.locator('dialog[open]')).toHaveCount(0);
  await swipe(browser, 'Gizmo');
  await app.screenshot('shopping-move-phone');
  await screen.getByRole('button', { name: 'Bakery' }).click();
  await expect.poll(() => headings(browser)).toEqual(['Bakery']);
  await expect(box(screen, 'Gizmo')).not.toBeChecked();
  await expect.poll(corrections).toEqual([{ name: 'gizmo', aisle: 'bakery' }]);

  // The item keeps what it was added with: a tick and its Undo are still allowed.
  await box(screen, 'Gizmo').click();
  await screen.getByRole('button', { name: 'Undo ticking Gizmo' }).click();
  await expect(box(screen, 'Gizmo')).not.toBeChecked();

  await browser.reload();
  await add(screen, 'gizmos');
  await expect(box(screen, 'gizmos')).toBeVisible();
  await expect.poll(() => headings(browser)).toEqual(['Bakery']);
  expect(actions(events)()).not.toContain('shopping-undo');
});

test('an unknown item moves out of Miscellaneous when a correction from another phone arrives with the signal', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  await browser.setNetwork('offline');
  for (const name of ['Gizmo', 'Milk']) await add(screen, name);
  await expect.poll(() => headings(browser)).toEqual(['Dairy & Eggs', 'Miscellaneous']);
  const fields = { id: { stringValue: 'n:gizmo' }, name: { stringValue: 'gizmo' }, aisle: { stringValue: 'snacks' } };
  await fetch(`${firestoreDocuments()}/aisles/n:gizmo`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  await browser.setNetwork('online');
  await expect.poll(() => headings(browser), { timeout: 60_000 }).toEqual(['Dairy & Eggs', 'Snacks']);
});

const shoppingRules = (allow: string) => RULES.replace(/(match \/shopping\/\{id\} \{)[\s\S]*?(\n    \}\n\n    match \/recipes)/, `$1\n      ${allow}$2`);
/** Waits for the app to report that the database refused this. */
const reported = (events: unknown[], action: string, code = 'permission-denied') => expect.poll(() => events.map(event => JSON.stringify(event))
  .includes(JSON.stringify({ action, outcome: 'failed', code })), { timeout: 60_000 }).toBe(true);

test('each change the database refuses is reported, by what was being done', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  for (const name of ['Milk', 'Bread']) await add(screen, name);
  await expect.poll(async () => (await stored()).length).toBe(2);
  await box(screen, 'Milk').click();
  await expect.poll(async () => (await stored()).filter(item => item.done).length).toBe(1);
  try {
    await publishRules(shoppingRules('allow read: if isHousehold();'));
    await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
    await reported(events, 'shopping-undo');
    await add(screen, 'Eggs');
    await reported(events, 'shopping-add');
    await expect(screen.getByRole('alert').filter({ hasText: 'could not save' })).toBeVisible();
    await box(screen, 'Bread').click();
    await reported(events, 'shopping-tick');
    await screen.getByRole('button', { name: 'Clear completed' }).click();
    await screen.getByRole('button', { name: 'Clear', exact: true }).click();
    await reported(events, 'shopping-clear');
    await swipe(browser, 'Bread');
    await screen.getByRole('button', { name: 'Snacks' }).click();
    await reported(events, 'shopping-aisle');
  } finally {
    await publishRules(RULES);
  }
});

test('a list that cannot be read is reported, and a report that could not be sent is sent later', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await browser.setViewport(PHONE);
  await signIn(browser, TODD);
  const events = [];
  let reachable = false;
  let delivered = false;
  let undelivered = 0;
  await browser.route(/\/api\/recipe-events$/, async route => {
    if (!reachable) return route.abort();
    // The server got it and could not pass it on.
    if (!delivered) {
      undelivered += 1;
      return route.fulfill({ status: 502 });
    }
    events.push(JSON.parse(route.request.postData ?? '{}'));
    await route.fallback();
  });
  try {
    await publishRules(shoppingRules('allow read, write: if false;'));
    await app.open('/shopping');
    await expect(screen.getByRole('alert').filter({ hasText: 'could not open' })).toBeVisible();
    reachable = true;
    await app.open('/recipes');
    await expect.poll(() => undelivered).toBeGreaterThan(0);
    expect(events).toEqual([]);
    delivered = true;
    await app.open('/recipes');
    await reported(events, 'shopping-sync');
  } finally {
    await publishRules(RULES);
  }
});

test('a change the database refuses after the page was closed is still reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await keptForOffline(browser);

  await browser.setNetwork('offline');
  await add(screen, 'Bananas');
  await box(screen, 'Milk').click();
  // The page that made these changes is gone, so nothing waits on them any more.
  await reloadOnceKept(browser);
  await expect(box(screen, 'Bananas')).toBeVisible({ timeout: 60_000 });
  try {
    await publishRules(shoppingRules('allow read: if isHousehold();'));
    await browser.setNetwork('online');
    await reported(events, 'shopping-add', 'not-applied');
    await reported(events, 'shopping-tick', 'not-applied');
  } finally {
    await publishRules(RULES);
  }
});

test('a phone that cannot keep the list, and would lose changes on a reload, reports it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  // As in a browser that denies the database its storage.
  await browser.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name.startsWith('firestore/')) throw new DOMException('refused', 'InvalidStateError');
      return open(name, version);
    };
  });
  await open(app, browser, screen);
  await reported(events, 'shopping-offline', 'memory-cache');
});

/** Lets the test make one of the device's databases refuse from a chosen moment. */
const breakable = browser => browser.addInitScript(() => {
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...asked: Parameters<typeof transaction>) {
    if (this.name.startsWith((window as { juliaRefuses?: string }).juliaRefuses ?? '\0')) throw new DOMException('refused', 'UnknownError');
    return transaction.apply(this, asked);
  };
});

/** Makes the named database refuse from now on. */
const refuse = (browser, database: string) => browser.evaluate(name => { (window as { juliaRefuses?: string }).juliaRefuses = name; }, database);
const actions = (events: unknown[]) => () => events.map(event => (event as { action: string }).action);

test('a sign-out that cannot remove the sign-in from the phone reports it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await breakable(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await refuse(browser, 'firebaseLocalStorageDb');
  await signOutButton(screen).click();
  await expect.poll(() => actions(events)().includes('sign-out'), { timeout: 60_000 }).toBe(true);
});

test('a phone whose database stops working reports the change it could not keep, and a sign-out that left the list behind', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await breakable(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await refuse(browser, 'firestore/');
  await add(screen, 'Eggs');
  await expect.poll(() => actions(events)().includes('shopping-add'), { timeout: 60_000 }).toBe(true);
  await add(screen, 'Rice');
  await expect.poll(() => actions(events)().filter(action => action === 'shopping-add').length, { timeout: 60_000 }).toBe(2);
  await signOutButton(screen).click();
  // Nothing can say what was sent, so it asks first.
  await screen.getByRole('button', { name: 'Sign out and lose them' }).click();
  await expect.poll(() => actions(events)().includes('sign-out'), { timeout: 60_000 }).toBe(true);
});

test('clearing an item the other phone has un-ticked keeps it and reports no problem', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await otherPhone('theirs', 'Bagels', true);
  await expect(doneSummary(browser)).toHaveText('Done (1)');
  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await screen.getByRole('button', { name: 'Clear', exact: true }).click();
  await otherPhone('theirs', 'Bagels', false);
  await browser.setNetwork('online');
  await expect(box(screen, 'Bagels')).not.toBeChecked({ timeout: 60_000 });
  // The refusal follows the list's own update by a moment; give it time to be shown and sent.
  await new Promise(resolve => setTimeout(resolve, 3000));
  await expect(screen.getByRole('alert').filter({ hasText: 'could not save' })).toHaveCount(0);
  expect(actions(events)()).not.toContain('shopping-clear');
});

test("what the list's offline worker says it could not keep is reported", { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await keptForOffline(browser);
  // The message public/sw.js posts; lib/service-worker.test.ts holds the worker to it.
  await browser.evaluate(() => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-failed', code: 'cache/quotaexceedederror' } }));
  });
  await reported(events, 'shopping-offline', 'cache/quotaexceedederror');
});

test('a removed member whose phone held changes not yet sent has that reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await browser.evaluate(() => {
    const uid = localStorage.getItem('julia.household-member.v1');
    localStorage.setItem('julia.unsent-shopping.v1', JSON.stringify([{ key: 'k', uid, page: 'earlier', id: 'x', op: 'add' }]));
  });
  await removeTodd();
  await expect.poll(() => events.map(event => JSON.stringify(event)), { timeout: 60_000 })
    .toContain(JSON.stringify({ action: 'shopping-sync', outcome: 'failed', code: 'discarded', count: 1 }));
});

test('ticking then undoing with no signal an item the other phone clears says nothing went wrong', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);

  await browser.setNetwork('offline');
  await box(screen, 'Milk').click();
  await screen.getByRole('button', { name: 'Undo ticking Milk' }).click();
  await otherPhoneClears('Milk');
  await browser.setNetwork('online');
  await expect.poll(stored, { timeout: 60_000 }).toEqual([{ name: 'Milk', aisle: 'dairy', done: false }]);
  // The refused tick is answered a moment after the Undo arrives; give it time to be shown and sent.
  await new Promise(resolve => setTimeout(resolve, 3000));
  await expect(screen.getByRole('alert').filter({ hasText: 'could not save' })).toHaveCount(0);
  expect(actions(events)()).not.toContain('shopping-tick');
});

const WORKER = new URL('../../../../../public/sw.js', import.meta.url);

test('a cache the offline worker cannot write is reported to the server, through the page', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const original = readFileSync(WORKER, 'utf8');
  try {
    // The app's own worker, on a device whose cache takes nothing.
    writeFileSync(WORKER, `Cache.prototype.put = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));\n${original}`);
    await open(app, browser, screen);
    await reported(events, 'shopping-offline', 'cache/quotaexceedederror');
  } finally {
    writeFileSync(WORKER, original);
  }
});

/** Writes what the server's Keep sync (scripts/keep-sync.ts) would. */
async function keepStatus(lastSyncHoursAgo: number, needsPerson: boolean) {
  const at = new Date(Date.now() - lastSyncHoursAgo * 3_600_000).toISOString();
  const fields = { startedAt: { stringValue: at }, lastSyncAt: { stringValue: at }, needsPerson: { booleanValue: needsPerson } };
  const response = await fetch(`${firestoreDocuments()}/keepSync/status`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

test('voice adding says when the list may be stale or needs a person, and reports it', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const reports = await recordRecipeEvents(browser);
  await keepStatus(0, false);
  await open(app, browser, screen);
  await expect(screen.getByText('Nothing on the list yet.')).toBeVisible();
  await expect(browser.locator('main [role="alert"]')).toHaveCount(0);
  await keepStatus(4, false);
  await expect(browser.locator('main [role="alert"]')).toContainText('Julia has not checked Google Keep since');
  await app.screenshot('shopping-keep-stale');
  await keepStatus(0, true);
  await expect(browser.locator('main [role="alert"]')).toContainText('Voice adding needs a person');
  await app.screenshot('shopping-keep-needs-person');
  await keepStatus(0, false);
  await expect(browser.locator('main [role="alert"]')).toHaveCount(0);
  await expect.poll(() => reports.filter(event => event.action === 'keep-sync').map(event => event.code)).toEqual(['stale', 'needs-person']);
});

const aisleHeadings = browser => () => browser.evaluate(() => [...document.querySelectorAll('main section h2')].map(heading => heading.textContent));
const moveUp = (screen, aisle: string) => screen.getByRole('button', { name: `Move ${aisle} up`, exact: true }).click();
const openOrder = (screen) => screen.getByRole('button', { name: 'Aisle order', exact: true }).click();

/** The household's kept order, or null when it has none. */
async function storedOrder(): Promise<string[] | null> {
  const response = await fetch(`${firestoreDocuments()}/aisleOrder/household`, { headers: OWNER });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  return (await response.json()).fields.order.arrayValue.values.map(value => value.stringValue);
}

test('the list follows the household aisle order, for every member and after a reload, until the standard one is put back', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await open(app, browser, screen);
  for (const name of ['Bananas', 'Milk', 'Bread']) await add(screen, name);
  await expect.poll(aisleHeadings(browser)).toEqual(['Produce', 'Dairy & Eggs', 'Bakery']);
  expect(await storedOrder()).toBeNull();

  await openOrder(screen);
  await moveUp(screen, 'Bakery');
  await moveUp(screen, 'Bakery');
  await moveUp(screen, 'Bakery');
  await app.screenshot('shopping-aisle-order-phone');
  await screen.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.poll(aisleHeadings(browser)).toEqual(['Bakery', 'Produce', 'Dairy & Eggs']);
  await expect.poll(async () => (await storedOrder())?.slice(0, 4)).toEqual(['bakery', 'produce', 'meat', 'dairy']);
  await app.screenshot('shopping-reordered-phone');
  await browser.reload();
  await expect.poll(aisleHeadings(browser), { timeout: 60_000 }).toEqual(['Bakery', 'Produce', 'Dairy & Eggs']);

  // The other member, with nothing of this order on the device.
  await browser.goto('/recipes');
  await signOut(browser);
  await signIn(browser, KATINA);
  await app.open('/shopping');
  await expect.poll(aisleHeadings(browser), { timeout: 60_000 }).toEqual(['Bakery', 'Produce', 'Dairy & Eggs']);

  await openOrder(screen);
  await screen.getByRole('button', { name: 'Use standard order' }).click();
  await expect(screen.getByRole('button', { name: 'Use standard order' })).toBeDisabled();
  await screen.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.poll(aisleHeadings(browser)).toEqual(['Produce', 'Dairy & Eggs', 'Bakery']);
  await expect.poll(storedOrder).toBeNull();
});

test('a refused aisle order says so where it was changed, leaves the order as it was, and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  for (const name of ['Bananas', 'Milk']) await add(screen, name);
  await expect.poll(async () => (await stored()).length).toBe(2);
  try {
    await publishRules(RULES.replace(/(match \/aisleOrder\/\{id\} \{)[\s\S]*?\n    \}/, '$1\n      allow read: if isHousehold();\n    }'));
    await openOrder(screen);
    await moveUp(screen, 'Dairy & Eggs');
    await reported(events, 'shopping-aisle-order');
    await expect(browser.locator('dialog[open] [role="alert"]')).toHaveText('Julia could not save the aisle order.');
    await app.screenshot('shopping-aisle-order-refused');
    await screen.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(screen.getByRole('alert').filter({ hasText: 'aisle order' })).toBeVisible();
    await expect.poll(aisleHeadings(browser)).toEqual(['Produce', 'Dairy & Eggs']);
    expect(await storedOrder()).toBeNull();
  } finally {
    await publishRules(RULES);
  }
});

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
/** The slow changes the page told the server of. */
const slow = events => events.filter(event => event.action === 'shopping-slow');

test('an item this phone hears of long after it was added is reported with its seconds, and an old one is not', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await otherPhone('old', 'Bagels');
  await open(app, browser, screen);
  await expect(box(screen, 'Bagels')).toBeVisible();
  // The other phone adds while this one is looking, and it arrives 11 seconds later.
  await wait(12_000);
  await otherPhone('late', 'Rye bread', false, new Date(Date.now() - 11_000).toISOString());
  await expect(box(screen, 'Rye bread')).toBeVisible();
  await expect.poll(() => slow(events).map(({ outcome, code }) => `${outcome} ${code}`)).toEqual(['ok hearing']);
  expect(slow(events)[0].count >= 11 && slow(events)[0].count < 20).toBe(true);
});

test('a change the database takes long to answer is reported with its seconds', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await expect(screen.getByText('Nothing on the list yet.')).toBeVisible();
  const writes = /Firestore\/Write\/channel/;
  await browser.route(writes, async route => {
    await wait(12_000);
    // The page may be gone by the end of the test.
    await route.fallback().catch(() => {});
  });
  await add(screen, 'Milk');
  await expect(box(screen, 'Milk')).toBeVisible();
  await expect.poll(() => slow(events).map(({ outcome, code }) => `${outcome} ${code}`)).toEqual(['ok sending']);
  expect(slow(events)[0].count >= 12).toBe(true);
  await browser.unroute(writes);
});

test('a list that hears nothing from its listener still shows what the other phone adds, and says so', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await expect.poll(async () => (await stored()).length).toBe(1);
  await keptForOffline(browser);
  // The listener is never answered from here on: the phone opens on what it kept and hears nothing more.
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await browser.route(/Firestore\/Listen\/channel/, async route => {
    await held;
    // The page may be gone by then.
    await route.abort().catch(() => {});
  });
  await browser.reload();
  await expect(box(screen, 'Milk')).toBeVisible({ timeout: 60_000 });
  await otherPhone('theirs', 'Bagels', false, new Date().toISOString());
  await expect(box(screen, 'Bagels')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => events.filter(event => event.action === 'shopping-guard').map(({ outcome, code }) => `${outcome} ${code}`)).toEqual(['ok open']);
  // A tick on the row it added is kept, and stored, and the next looks do not undo it.
  await box(screen, 'Bagels').click();
  await expect.poll(async () => (await stored()).find(item => item.name === 'Bagels')?.done).toBe(true);
  await wait(9_000);
  await expect(doneSummary(browser)).toHaveText('Done (1)');
  await expect(boxes(browser)).toHaveCount(2);
  release();
});

test('every change says how long each of its parts took, on this phone and from the other', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await open(app, browser, screen);
  await expect(boxes(browser)).toHaveCount(0);
  await add(screen, 'Milk');
  await otherPhone('theirs', 'Bagels', false, new Date().toISOString());
  await expect(box(screen, 'Bagels')).toBeVisible();
  const halves = () => events.filter(event => event.action === 'shopping-timing').flatMap(event => event.timing ?? []);
  const has = (kind: string, fields: string[]) => halves().some(half => half.kind === kind && half.op === 'add' && fields.every(name => half[name] !== undefined));
  // Halves wait a few seconds to be sent together.
  await expect.poll(() => has('sent', ['made', 'tap', 'took', 'rtt', 'link']), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => has('heard', ['made', 'at', 'screen', 'since', 'age', 'way', 'rtt', 'link']), { timeout: 20_000 }).toBe(true);
  expect(JSON.stringify(halves())).not.toMatch(/Milk|Bagels|theirs/);
});

/**
 * Gives the phone a different number at every draw, across reloads, so that no list query is
 * asked twice by chance (lib/shopping/fresh-list.ts draws one of a fixed set).
 */
const drawInTurn = browser => browser.addInitScript(marks => {
  Math.random = () => {
    const drawn = Number(localStorage.getItem('test.drawn') ?? 0);
    localStorage.setItem('test.drawn', String(drawn + 1));
    return ((drawn % marks) + 0.5) / marks;
  };
}, MARKS);

/** What each listener sent to the database from now on asks for, and whether it asks to resume. */
async function recordListens(browser) {
  const asked: { collection: string; resumes: boolean; leftOut?: string }[] = [];
  await browser.route(/Firestore\/Listen\/channel/, async route => {
    for (const [key, value] of new URLSearchParams(route.request.postData ?? '')) {
      if (!key.endsWith('__data__')) continue;
      const target = JSON.parse(value).addTarget;
      const collection = target?.query?.structuredQuery.from[0].collectionId;
      const leftOut = target?.query?.structuredQuery.where?.fieldFilter.value.referenceValue?.split('/').pop();
      if (collection) asked.push({ collection, resumes: Boolean(target.resumeToken || target.readTime), leftOut });
    }
    await route.fallback();
  });
  return asked;
}

test('reopening the list asks for it afresh, never resuming, and drops what the other phone cleared meanwhile', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await drawInTurn(browser);
  await open(app, browser, screen);
  await add(screen, 'Milk');
  await add(screen, 'Bananas');
  await expect.poll(async () => (await stored()).length).toBe(2);
  await keptForOffline(browser);
  await browser.reload();
  await expect(box(screen, 'Milk')).toBeVisible();
  await app.open('about:blank');
  await otherPhoneClears('Milk');

  const asked = await recordListens(browser);
  await app.open('/shopping');
  await expect(box(screen, 'Milk')).toHaveCount(0);
  await expect(box(screen, 'Bananas')).toBeVisible();
  // The dev server subscribes twice.
  await expect.poll(() => asked.some(one => one.collection === 'shopping')).toBe(true);
  expect(asked.filter(one => one.collection === 'shopping' && one.resumes)).toEqual([]);
  for (const one of asked.filter(one => one.collection === 'shopping')) expect(one.leftOut).toMatch(/^julia-list-\d{1,3}$/);
  // The other listeners still resume, which shows the check can tell.
  expect(asked.some(one => one.resumes)).toBe(true);

  // What was dropped stays dropped in the copy on the device.
  await browser.setNetwork('offline');
  await browser.reload();
  await expect(box(screen, 'Bananas')).toBeVisible({ timeout: 60_000 });
  await expect(box(screen, 'Milk')).toHaveCount(0);
  await browser.setNetwork('online');
});

/** Lets the test hold back what the list's listener is sent, from a chosen moment, as a silent one does (JUL-513). */
const silenceable = browser => browser.addInitScript(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const answer = await real(input, init);
    const address = String((input as Request).url ?? input);
    if (!address.includes('/Listen/channel') || !answer.body) return answer;
    return new Response(answer.body.pipeThrough(new TransformStream({
      async transform(chunk, controller) {
        while ((window as { silent?: boolean }).silent) await new Promise(done => setTimeout(done, 100));
        controller.enqueue(chunk);
      },
    })), answer);
  };
});
const silence = browser => browser.evaluate(() => { (window as { silent?: boolean }).silent = true; });
const putAway = (browser, state: 'hidden' | 'visible') => browser.evaluate(state => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
/** The other phone clears an item away. */
async function otherPhoneRemoves(id: string) {
  const response = await fetch(`${firestoreDocuments()}/shopping/${id}`, { method: 'DELETE', headers: OWNER });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}
/** Every row on the screen, the done ones too, as "Milk" or "Milk (done)". */
const onScreen = browser => () => browser.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('main li > label > input[type=checkbox]')]
  .map(input => `${input.nextElementSibling?.textContent}${input.checked ? ' (done)' : ''}`).sort());
const shows = (browser, rows: string[]) => expect.poll(onScreen(browser), { timeout: 5_000 }).toEqual([...rows].sort());

test('with the listener silent, what the other phone adds, ticks, un-ticks and removes shows within 5 seconds', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await silenceable(browser);
  await otherPhone('milk', 'Milk');
  await otherPhone('eggs', 'Eggs', true);
  await otherPhone('rice', 'Rice');
  await open(app, browser, screen);
  await shows(browser, ['Eggs (done)', 'Milk', 'Rice']);
  await silence(browser);
  /** Whether one row is on the screen as said (or, for null, gone) within 5 seconds of the other phone's change. */
  const within = (name: string, row: string | null) => expect.poll(async () => (await onScreen(browser)()).filter(one => one.startsWith(name)), { timeout: 5_000 })
    .toEqual(row === null ? [] : [row]).then(() => true, () => false);
  await otherPhone('bagels', 'Bagels');
  const add = await within('Bagels', 'Bagels');
  await otherPhone('milk', 'Milk', true);
  const tick = await within('Milk', 'Milk (done)');
  await otherPhone('eggs', 'Eggs');
  // Before the tick below is looked at, so that a list that never heard the other phone cannot pass by standing still.
  const untick = await within('Eggs', 'Eggs');
  await otherPhoneRemoves('rice');
  const remove = await within('Rice', null);
  expect({ add, tick, untick, remove }).toEqual({ add: true, tick: true, untick: true, remove: true });
});

test('coming back to a list whose listener stays silent shows a clear and an add that leave both counts as they were', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await silenceable(browser);
  await otherPhone('milk', 'Milk');
  await open(app, browser, screen);
  await shows(browser, ['Milk']);
  await silence(browser);
  await putAway(browser, 'hidden');
  await otherPhone('milk', 'Milk', true);
  await otherPhoneRemoves('milk');
  await otherPhone('oregano', 'Oregano');
  await putAway(browser, 'visible');
  await shows(browser, ['Oregano']);
});

test('what is ticked, added and cleared here with no signal is not undone by the looks on coming back', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await silenceable(browser);
  await otherPhone('milk', 'Milk');
  await otherPhone('eggs', 'Eggs', true);
  await open(app, browser, screen);
  await shows(browser, ['Eggs (done)', 'Milk']);
  await browser.setNetwork('offline');
  await browser.locator('main details > summary').click();
  await screen.getByRole('button', { name: 'Clear completed' }).click();
  await browser.locator('dialog[open] button:text-is("Clear")').tap();
  await box(screen, 'Milk').click();
  await add(screen, 'Bagels');
  await shows(browser, ['Bagels', 'Milk (done)']);
  await otherPhone('tea', 'Tea');
  await silence(browser);
  await browser.setNetwork('online');
  await shows(browser, ['Bagels', 'Milk (done)', 'Tea']);
  await expect.poll(async () => (await stored()).map(one => `${one.name}${one.done ? ' (done)' : ''}`), { timeout: 30_000 }).toEqual(['Bagels', 'Milk (done)', 'Tea']);
  await shows(browser, ['Bagels', 'Milk (done)', 'Tea']);
});

test('a quiet opening and a quiet return ask for two counts and a sum at a time, and stop', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const asked: string[] = [];
  await browser.route(/documents:run(Aggregation)?Query/, async route => {
    // The list's own alone: the recipe library counts too.
    if (/"collectionId":\s*"shopping"/.test(route.request.postData ?? '')) asked.push(route.request.url.includes('Aggregation') ? 'count' : 'list');
    await route.fallback();
  });
  await otherPhone('milk', 'Milk');
  await open(app, browser, screen);
  await new Promise(done => setTimeout(done, 36_000));
  const opening = asked.splice(0);
  await putAway(browser, 'hidden');
  await putAway(browser, 'visible');
  await new Promise(done => setTimeout(done, 36_000));
  console.log(`quiet opening: ${opening.filter(one => one === 'count').length} counts, ${opening.filter(one => one === 'list').length} lists; quiet return: ${asked.filter(one => one === 'count').length} counts, ${asked.filter(one => one === 'list').length} lists`);
  expect([opening.filter(one => one === 'list').length, asked.filter(one => one === 'list').length]).toEqual([0, 1]);
  expect(opening.length).toBeGreaterThan(30);
  expect(opening.length).toBeLessThanOrEqual(63);
  expect(asked.length).toBeLessThanOrEqual(64);
  // And stopped: nothing more is asked.
  const stopped = asked.length;
  await new Promise(done => setTimeout(done, 5_000));
  expect(asked.length).toBe(stopped);
});
