import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { KATINA, RULES, TODD, firestoreOrigin, publishRules, readingSettled, recordRecipeEvents, reloadOf, resetHousehold, rows, setMembers, signIn, signOut, storedRecipeCount } from './household';

const BOX = 'Paste a link, or the recipe’s text';
const KEPT = /\/recipes\/(?!new$|import$)[^/]+$/;
const TEXT = 'Lantern Loaf\nIngredients\n3 cups flour\n1 teaspoon salt\nMethod\nKnead the dough.\nBake until golden.';
const recipe = {
  '@context': 'https://schema.org', '@type': 'Recipe', name: 'Moonbean Stew', recipeYield: '4 servings', totalTime: 'PT25M',
  recipeIngredient: ['2 cups moonbeans', '1 small onion'],
  recipeInstructions: [{ '@type': 'HowToStep', text: 'Soften the onion.' }, { '@type': 'HowToStep', text: 'Simmer the moonbeans.' }],
};

// The test's own recipe site. The app reads 127.0.0.1 only while it runs
// against the emulators, as it does here.
let server;
let site;
let requests;
test.beforeEach(async () => {
  await resetHousehold();
  requests = [];
  server = createServer((request, response) => {
    requests.push(request.url);
    const open = request.url.startsWith('/stew');
    response.writeHead(open ? 200 : 402, { 'Content-Type': 'text/html; charset=utf-8' });
    // A refusal that still carried the recipe would be read from it, so this one does not.
    response.end(open ? `<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body>Kitchen</body></html>` : 'Payment required');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${server.address().port}`;
});
test.afterEach(async () => {
  server.closeAllConnections();
  server.close();
});

async function read(app, screen, pasted) {
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(pasted);
  await screen.getByRole('button', { name: 'Read recipe' }).click();
}

test('a link is read, kept and seen by the other member, and the same link opens the recipe already there', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  await read(app, screen, `${site}/stew`);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
  await expect(screen.getByLabel('Title')).toHaveValue('Moonbean Stew');
  await expect(screen.getByLabel('Serves or makes')).toHaveValue('4 servings');
  await expect(screen.getByLabel('Total time in minutes')).toHaveValue('25');
  expect(await storedRecipeCount()).toBe(0);
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Moonbean Stew');

  await signOut(browser);
  await signIn(browser, KATINA);
  await expect(rows(browser)).toHaveCount(1);
  await expect(rows(browser).first()).toContainText('25 min · serves 4');
  await expect(rows(browser).first()).toContainText('127.0.0.1');

  const before = requests.length;
  await read(app, screen, `${site}/stew/?utm_source=mail#comments`);
  await expect(screen.getByText('You already have this: Moonbean Stew')).toBeVisible();
  expect(requests.length).toBe(before);
  await screen.getByRole('link', { name: 'Open the recipe you have' }).click();
  await browser.waitForURL(KEPT);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Moonbean Stew');
  expect({ stored: await storedRecipeCount(), events: events.filter(event => event.action === 'import') })
    .toEqual({ stored: 1, events: [{ action: 'import', outcome: 'ok' }] });
});

test('a site that refuses the link leads to pasting, and the pasted recipe keeps the link', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, `${site}/refused`);
  const alert = screen.getByRole('alert').filter({ hasText: '127.0.0.1 blocks links.' });
  await expect(alert).toContainText('On a computer, open the recipe page and press the Send to Julia button. You get the button in Settings, under Browser button.');
  await expect(screen.getByLabel(BOX)).toHaveValue('');
  await expect(screen.getByLabel(BOX)).toBeFocused();
  await expect(screen.getByText(/Link kept for this recipe/)).toContainText(`${site}/refused`);
  await app.screenshot('household-import-refused');

  await screen.getByLabel(BOX).fill(TEXT);
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await readingSettled(browser);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  await expect(browser.locator('article').getByRole('link', { name: /127\.0\.0\.1/ })).toHaveAttribute('href', `${site}/refused`);
  await app.screenshot('household-import-recipe');
});

test('a recipe that came from a saved copy says so on the review screen', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  // The answer the import route gives for such a recipe, written out here.
  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ status: 'recipe', draft: {
      title: 'Moonbean Stew', ingredients: '2 cups moonbeans', steps: 'Simmer the moonbeans.', yield: '', totalMinutes: null,
      source: 'https://www.kitchen.example/recipes/moonbean-stew', leftOut: [], unsure: false, doubts: [],
      copy: { from: 'archive', captured: '20260312090000' },
    } }),
  }));
  await read(app, screen, 'https://www.kitchen.example/recipes/moonbean-stew');
  const line = browser.locator('form p:has(a[href*="kitchen.example"])');
  await expect(line).toContainText('From a saved copy of kitchen.example');
  await expect(line).toContainText('(captured 12 Mar 2026)');
  await expect(line.getByRole('link')).toHaveAttribute('href', 'https://www.kitchen.example/recipes/moonbean-stew');
});

test('a Keep after library access is taken away says so and is reported', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  await read(app, screen, TEXT);
  await readingSettled(browser);
  // The rules refuse writing only, so the look for a copy still answers and the save itself is
  // what fails. Taking the member off the list instead turns them away before there is anything to press.
  try {
    await publishRules(RULES.replace(/(match \/recipes\/\{id\} \{)[\s\S]*?(\n    \}\n  \}\n\})/, '$1\n      allow read: if isHousehold();$2'));
    let commits = 0;
    await browser.route(/documents:commit/, async route => {
      commits += 1;
      await route.fallback();
    });
    await screen.getByRole('button', { name: 'Keep' }).click();
    await expect(screen.getByText(/Julia could not keep this recipe/)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => events.filter(event => event.action === 'import'))
      .toEqual([{ action: 'import', outcome: 'failed', code: 'permission-denied' }]);
    // The save was attempted. A refused look for a copy would stop before this.
    expect(commits).toBeGreaterThan(0);
  } finally {
    await publishRules(RULES);
  }
  expect(await storedRecipeCount()).toBe(0);
});

test('two Keep submissions in one task store one recipe', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await read(app, screen, TEXT);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeVisible();
  await readingSettled(browser);
  await browser.evaluate(() => {
    const form = document.querySelector('form');
    form.requestSubmit();
    form.requestSubmit();
    return 'submitted twice';
  });
  await browser.waitForURL(KEPT);
  expect(await storedRecipeCount()).toBe(1);
});

test('a Keep that cannot reach the library says so, is reported, and stores one recipe when pressed again', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  const events = await recordRecipeEvents(browser);
  await read(app, screen, TEXT);
  await screen.getByLabel('Title').fill('Lantern Loaf, Corrected');
  await readingSettled(browser);
  await browser.route(`${firestoreOrigin()}/**`, route => route.abort());
  await screen.getByRole('button', { name: 'Keep' }).click();
  await expect(screen.getByText(/Julia could not keep this recipe/)).toBeVisible({ timeout: 60_000 });
  await expect(screen.getByLabel('Title')).toHaveValue('Lantern Loaf, Corrected');

  await browser.unroute(`${firestoreOrigin()}/**`);
  await screen.getByRole('button', { name: 'Keep' }).click();
  await browser.waitForURL(KEPT);
  expect({ stored: await storedRecipeCount(), outcomes: events.filter(event => event.action === 'import').map(({ outcome }) => outcome) })
    .toEqual({ stored: 1, outcomes: ['failed', 'ok'] });
});

for (const [when, refused] of [['', false], [', also when the browser refuses to store the notice', true]] as const) {
  test(`a member removed while reviewing an import is turned away, and nothing is saved${when}`, { tags: ['household'] }, async ({ app, browser, screen }) => {
    await signIn(browser, TODD);
    await read(app, screen, TEXT);
    await readingSettled(browser);
    await expect(screen.getByRole('button', { name: 'Keep' })).toBeVisible();
    const draft = () => browser.evaluate(() => sessionStorage.getItem('julia.import-progress.v1') ?? '');
    await expect.poll(draft).toContain('Lantern Loaf');
    if (refused) {
      await browser.evaluate(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (key === 'julia.turned-away.v1') throw new DOMException('refused', 'SecurityError');
          return write.call(this, key, value);
        };
      });
    }
    const reloaded = await reloadOf(browser);
    await setMembers(KATINA);
    // With the notice stored the app reloads; without it the refusal stays on this page.
    if (!refused) await reloaded();
    await expect(screen.getByRole('alert').filter({ hasText: `${TODD} is not part of this household.` })).toBeVisible();
    await expect(screen.getByRole('button', { name: 'Keep' })).toHaveCount(0);
    await expect.poll(draft).not.toContain('Lantern Loaf');
    expect(await storedRecipeCount()).toBe(0);
  });
}
