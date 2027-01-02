import { readFileSync } from 'node:fs';

import { expect } from 'e2e';

// Household specs run against the local Auth and Firestore emulators the config
// starts. "Bearer owner" is the emulator's admin access: it skips
// firestore.rules, the way only the Firebase console can in production.
// The config names this run's emulators in the environment.
function named(variable: string): string {
  const value = process.env[variable];
  if (!value) throw new Error(`${variable} is not set: household specs run against the emulators of a local run`);
  return value;
}
const project = () => named('NEXT_PUBLIC_EMULATOR_PROJECT_ID');
/** The origin of this run's Firestore emulator. */
export const firestoreOrigin = () => `http://${named('FIRESTORE_EMULATOR_HOST')}`;
const database = () => `projects/${project()}/databases/(default)/documents`;
/** The documents of this run's database, over the emulator's REST API. */
export const firestoreDocuments = () => `${firestoreOrigin()}/v1/${database()}`;
const OWNER = { Authorization: 'Bearer owner' };

export const TODD = 'todd@household.test';
export const KATINA = 'katina@household.test';
export const STRANGER = 'stranger@elsewhere.test';

/** The recipe rows on `/recipes`, in the order the page lists them. */
export const rows = browser => browser.locator('ul[aria-label="Recipes"] li');

/** The three strings a recipe page shows, as the page renders them. */
export function shownText(browser) {
  return browser.evaluate(() => ({
    title: document.querySelector('[data-testid="recipe-title"]')?.textContent ?? null,
    ingredients: document.querySelector('[data-testid="recipe-ingredients"]')?.textContent ?? null,
    steps: document.querySelector('[data-testid="recipe-steps"]')?.textContent ?? null,
  }));
}

async function ok(response) {
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}: ${await response.text()}`);
}

/** Waits until the AI reading a review asks for by itself has come back, since Keep waits for it too. */
export async function readingSettled(browser) {
  await expect(browser.locator('[data-testid="reading"], [data-testid="reading-problem"]')).toBeVisible({ timeout: 60_000 });
}

/** Empties both emulators and makes Todd and Katina the household. */
export async function resetHousehold() {
  await ok(await fetch(`${firestoreOrigin()}/emulator/v1/${database()}`, { method: 'DELETE' }));
  await ok(await fetch(`http://${named('FIREBASE_AUTH_EMULATOR_HOST')}/emulator/v1/projects/${project()}/accounts`, { method: 'DELETE' }));
  await setMembers(TODD, KATINA);
}

/** Makes these, and nobody else, the household. */
export const RULES = readFileSync(new URL('../../../../../firestore.rules', import.meta.url), 'utf8');

/** Publishes rules to this run's emulator, as `pnpm run provision:firebase` does to the household. Put RULES back after. */
export async function publishRules(rules: string) {
  const project = firestoreDocuments().split('/projects/')[1].split('/')[0];
  const response = await fetch(`${firestoreOrigin()}/emulator/v1/projects/${project}:securityRules`, {
    method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
  });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
}

export async function setMembers(...emails: string[]) {
  await ok(await fetch(`${firestoreDocuments()}/household/members`, {
    method: 'PATCH',
    headers: { ...OWNER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { emails: { arrayValue: { values: emails.map(stringValue => ({ stringValue })) } } } }),
  }));
}

/**
 * Records the `/api/recipe-events` reports the page sends and lets them through.
 * A route covers every tab, so it is unaffected by the sign-in popup closing
 * itself, which is where a wait on the active tab dies.
 */
export async function recordRecipeEvents(browser) {
  const events = [];
  await browser.route(/\/api\/recipe-events$/, async route => {
    // A GET asks the server its time (lib/shopping/timing.ts) and reports nothing.
    if (route.request.method !== 'GET') events.push(JSON.parse(route.request.postData ?? '{}'));
    await route.fallback();
  });
  return events;
}

/** The recipes stored in the household library, as the emulator's REST answer holds them. */
export async function storedRecipes() {
  const response = await fetch(`${firestoreDocuments()}/recipes?pageSize=1000`, { headers: OWNER });
  await ok(response);
  return (await response.json()).documents ?? [];
}

/** Number of recipes stored in the household library. */
export async function storedRecipeCount() {
  return (await storedRecipes()).length;
}

/**
 * Opens the emulator's Google popup and its "Add new account" form. The popup is
 * a second tab: waitForPopup makes it the active tab, so `browser.locator` finds
 * its fields until it closes itself.
 *
 * The popup draws the account chooser before it can give it a click handler. Its
 * script waits on material-components-web from unpkg.com, and the chooser is
 * drawn while that request is still out, so a tap landing in that gap is
 * swallowed: it reports success and leaves the form closed. Wait for the page to
 * finish parsing, which cannot happen before the chooser's own script has run.
 */
export async function openSignInPopup(browser) {
  await browser.waitForPopup(() => browser.locator('button:text-is("Sign in with Google")').tap());
  await browser.evaluate(() => document.readyState === 'loading'
    ? new Promise(resolve => document.addEventListener('DOMContentLoaded', () => resolve('scripts ran'), { once: true }))
    : Promise.resolve('scripts ran'));
  await browser.locator('#add-account-button').tap();
  await browser.locator('#email-input').waitFor();
}

/**
 * Signs in without drawing the popup: the emulator is asked for a Google sign-in of this address,
 * and what Firebase keeps of one is put where the app looks for it. Every call makes its own, so no
 * test rests on another, and the device holds nothing else. A test of signing in or out, or with a
 * second member, goes through the popup (signInThroughPopup).
 */
export async function signIn(browser, email) {
  const response = await fetch(`http://${named('FIREBASE_AUTH_EMULATOR_HOST')}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestUri: 'http://localhost', returnSecureToken: true, postBody: `providerId=google.com&id_token=${encodeURIComponent(JSON.stringify({ sub: email, email, email_verified: true }))}` }),
  });
  await ok(response);
  const { localId: uid, idToken, refreshToken } = await response.json();
  // Any page of the app's origin will do, and this one runs none of the app.
  await browser.goto('/api/health');
  await browser.evaluate(user => new Promise((resolve, reject) => {
    const opening = indexedDB.open('firebaseLocalStorageDb', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const writing = opening.result.transaction('firebaseLocalStorage', 'readwrite');
      writing.objectStore('firebaseLocalStorage').put({ fbase_key: `firebase:authUser:${user.apiKey}:[DEFAULT]`, value: user });
      writing.oncomplete = () => { opening.result.close(); resolve('kept'); };
      writing.onerror = () => reject(writing.error);
    };
  }), {
    uid, email, emailVerified: true, isAnonymous: false, apiKey: 'demo-key', appName: '[DEFAULT]',
    providerData: [{ providerId: 'google.com', uid: email, email, displayName: null, phoneNumber: null, photoURL: null }],
    stsTokenManager: { accessToken: idToken, refreshToken, expirationTime: Date.now() + 3_600_000 },
  });
  await browser.goto('/recipes');
  await expect(browser.locator('body')).toContainText(`Signed in as ${email}`);
}

/** Signs in through the app's own sign-in button, popup and account form. */
export async function signInThroughPopup(browser, email) {
  await browser.goto('/recipes');
  await openSignInPopup(browser);
  await browser.locator('#email-input').fill(email);
  await browser.locator('#sign-in').tap();
  await expect(browser.locator('body')).toContainText(`Signed in as ${email}`);
}

/**
 * Leaves the household through the app's own Sign out button, which clears the
 * session the way a person does. e2e gives a test one browser context, so the
 * second member is another sign-in in the same tab, not a second browser.
 */
export async function signOut(browser) {
  await browser.locator('button:text-is("Sign out")').tap();
  await expect(browser.locator('button:text-is("Sign in with Google")')).toBeVisible();
}

/**
 * Marks this page, and returns what waits until the app has reloaded it. The refusal is on the
 * screen before the reload, so what is read after it must wait for the new page.
 */
export async function reloadOf(browser) {
  await browser.evaluate(() => { (window as { beforeReload?: boolean }).beforeReload = true; });
  return () => expect.poll(() => browser.evaluate(() => (window as { beforeReload?: boolean }).beforeReload ?? false).catch(() => true), { timeout: 60_000 }).toBe(false);
}

/**
 * Reloads with writes still waiting for a signal. The device keeps a write a moment after the click
 * that made it, and a reload in that moment loses it, so this waits until every change the app has
 * noted is in Firestore's queue on the device. `check-offline-reload` holds specs to it.
 */
export async function reloadOnceKept(browser) {
  await expect.poll(() => browser.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // lib/shopping/unsent.ts writes a note in the same moment as the click.
    const noted = JSON.parse(localStorage.getItem('julia.unsent-shopping.v1') ?? '[]').length;
    let queued = 0;
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith('firestore/')) continue;
      const database = await done(indexedDB.open(name));
      queued += await done(database.transaction('mutations').objectStore('mutations').count());
      database.close();
    }
    return noted > 0 && queued >= noted;
  }), { timeout: 60_000 }).toBe(true);
  await browser.reload();
}
