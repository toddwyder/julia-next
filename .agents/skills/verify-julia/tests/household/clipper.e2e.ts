import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { READ_PAGE } from '../../../../../lib/web-clipper';
import { BOX, emptyLibrary, enter, keep, keptCount } from '../decisions/library';
import { recordRecipeEvents, readingSettled } from './household';

// A site on another origin than Julia. The browser answers for it, so nothing is
// there for Julia's server to fetch: a recipe on screen came from the page sent.
const SITE = 'https://kitchen.example';
const PAGE = `<!doctype html><title>Kitchen</title><style>.consent { display: none }</style>
<div class="consent"><h1>We value your privacy</h1></div><h1>Button Broth</h1>
<h2>Ingredients</h2><ul><li>3 cups water</li><li>1 teaspoon salt</li></ul>
<h2>Method</h2><ol><li>Boil the water.</li><li>Add the salt.</li></ol>`;
const NEWS = '<!doctype html><title>Kitchen</title><h1>News</h1>';

test.beforeEach(emptyLibrary);

/** The reports about the button and the Import screen, as they were sent. */
const about = (events: { action: string; page?: number }[]) => () => events.filter(event => ['clip', 'import'].includes(event.action))
  // A page's length is not the test's to say, only whether one came across.
  .map(event => (event.page ? { ...event, page: 'sent' } : event));
/** What a press reports about what it brought. */
const PAGE_SENT = { page: 'sent', jsonld: 0, found: 'yes' };

// As a site that keeps the tabs apart: the page cannot be handed over, only what is in the address.
const DATA_ONLY = `<!doctype html><title>Kitchen</title><h1>Severed Soup</h1><script type="application/ld+json">${JSON.stringify([{
  '@context': 'http://schema.org', '@type': ['Recipe'], name: 'Severed Soup', review: [{ reviewBody: 'Lovely.' }],
  recipeIngredient: ['3 cups water', '1 teaspoon salt'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Boil the water with the salt.' }],
}])}</script>`;

/** Signs in, makes this browser's button and serves the site it is pressed on. */
async function withButton(app, browser) {
  await enter(browser);
  await browser.route(/^https:\/\/kitchen\.example\//, route => route.fulfill({
    status: 200, contentType: 'text/html', body: route.request.url.endsWith('/news') ? NEWS : PAGE,
  }));
  await app.open('/settings/browser-button');
  const bookmark = await browser.locator('main a[href^="javascript:"]').getAttribute('href');
  const code = decodeURIComponent(bookmark!.slice('javascript:'.length));
  const julia = await browser.evaluate(() => location.origin);
  /** Presses the button on the page that is open. */
  const press = () => browser.waitForPopup(() => browser.evaluate(run => { setTimeout(run); }, code));
  return { julia, press };
}

test('The browser button sends the open page to Julia to check and keep, and says when it is already kept.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia, press } = await withButton(app, browser);

  await browser.goto(`${SITE}/broth`);
  await press();
  await expect(browser).toHaveURL(`${julia}/recipes/import`);
  await expect(screen.getByLabel('Title')).toHaveValue('Button Broth');
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue('3 cups water\n1 teaspoon salt');
  await expect(screen.getByLabel('Web link')).toHaveValue(`${SITE}/broth`);
  expect(await keptCount(browser)).toBe(0);
  await keep(browser, screen);
  expect(await keptCount(browser)).toBe(1);

  await browser.goto(`${SITE}/broth`);
  await press();
  await expect(screen.getByRole('button', { name: 'Read the link again anyway' })).toBeVisible();
  // Asked again, Julia reads the page she was sent, not the address.
  await screen.getByRole('button', { name: 'Read the link again anyway' }).click();
  await expect(screen.getByLabel('Title')).toHaveValue('Button Broth');
  await expect.poll(about(events)).toEqual([
    { action: 'clip', outcome: 'ok', code: 'page-received', ...PAGE_SENT },
    { action: 'import', outcome: 'ok' },
    { action: 'clip', outcome: 'ok', code: 'already-kept', ...PAGE_SENT },
    { action: 'clip', outcome: 'ok', code: 'page-received', ...PAGE_SENT },
  ]);
});

test('A site that keeps the two tabs apart still has its recipe brought by the button.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia, press } = await withButton(app, browser);
  await browser.route(/^https:\/\/kitchen\.example\/apart$/, route => route.fulfill({
    status: 200, contentType: 'text/html', headers: { 'Cross-Origin-Opener-Policy': 'same-origin' }, body: DATA_ONLY,
  }));

  await browser.goto(`${SITE}/apart`);
  await press();
  await expect(browser).toHaveURL(`${julia}/recipes/import`);
  await expect(screen.getByLabel('Title')).toHaveValue('Severed Soup');
  await expect(screen.getByLabel('Ingredients, one on each line')).toHaveValue('3 cups water\n1 teaspoon salt');
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'ok', code: 'page-not-received', page: 0, jsonld: 1, found: 'yes' }]);
});

test('A site that opens Julia without the button from this browser is not heard, and is not told she is there.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia } = await withButton(app, browser);

  await browser.goto(`${SITE}/broth`);
  await browser.waitForPopup(() => browser.evaluate(origin => {
    setTimeout(() => {
      const tab = window.open(`${origin}/recipes/import#clip=${encodeURIComponent(location.href)}&key=made-up`, '_blank')!;
      window.addEventListener('message', () => { document.title = 'told'; });
      setInterval(() => tab.postMessage({ html: document.documentElement.outerHTML, key: 'made-up' }, origin), 200);
    });
  }, julia));
  await expect(screen.getByText('not made in this browser', { exact: false })).toBeVisible();
  await expect(screen.getByLabel(BOX)).toHaveValue(`${SITE}/broth`);
  await expect(screen.getByRole('heading', { name: 'Check the recipe' })).toBeHidden();
  await browser.tabs()[0]!.activate();
  expect(await browser.evaluate(() => document.title)).toBe('Kitchen');
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'other-button' }]);
});

test('A press that brings no recipe, a fault in the server and a crash of the screen are each reported.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { press } = await withButton(app, browser);
  const pressOn = async (path: string) => {
    await browser.tabs()[0]!.activate();
    await browser.goto(`${SITE}${path}`);
    await press();
  };

  // No recipe on the page, and none to find at its link, so Julia says what she got.
  await pressOn('/news');
  await expect(screen.getByText('Julia got the page from your browser, but could not pick out a recipe on it.', { exact: false })).toBeVisible();

  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"status":"failed"}' }));
  await pressOn('/broth');
  await expect(screen.getByText('Julia could not read that link just now', { exact: false })).toBeVisible();

  // An answer the review screen cannot draw.
  await browser.unroute(/\/api\/recipe-import$/);
  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"recipe","draft":{}}' }));
  await pressOn('/broth');
  await expect(screen.getByText('This screen stopped working', { exact: false })).toBeVisible();

  await expect.poll(about(events)).toEqual([
    { action: 'clip', outcome: 'turned-away', code: 'no-recipe', ...PAGE_SENT, found: 'no' },
    { action: 'clip', outcome: 'failed', code: 'failed', ...PAGE_SENT, found: 'no' },
    { action: 'clip', outcome: 'ok', code: 'page-received', ...PAGE_SENT },
    { action: 'import', outcome: 'failed', code: 'screen-crashed' },
  ]);
});

test('A connection lost before the sent page is read says so, stops reading and is reported once the connection is back.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia } = await withButton(app, browser);
  const bookmark = await browser.locator('main a[href^="javascript:"]').getAttribute('href');
  const key = decodeURIComponent(bookmark!).match(/"([0-9a-f]{32})"/)![1];

  // A site that hears Julia ask for the page and never hands it over, so she is still
  // waiting for it when the connection goes.
  await browser.goto(`${SITE}/broth`);
  await browser.waitForPopup(() => browser.evaluate(address => {
    window.addEventListener('message', () => { document.title = 'asked'; });
    setTimeout(() => window.open(address, '_blank'));
  }, `${julia}/recipes/import#clip=${encodeURIComponent(`${SITE}/broth`)}&key=${key}`));
  const [site, tab] = [browser.tabs()[0]!, browser.tabs().at(-1)!];
  await site.activate();
  await expect.poll(() => browser.evaluate(() => document.title)).toBe('asked');
  await browser.setNetwork('offline');
  await tab.activate();

  await expect(screen.getByRole('alert').filter({ hasText: 'Reading a link needs a connection.' })).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Stop' })).toBeHidden();
  await expect(screen.getByRole('button', { name: 'Read recipe' })).toBeEnabled();
  expect(about(events)()).toEqual([]);
  await browser.setNetwork('online');
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'offline' }]);
});

test('A button link that makes no sense, a Stop and a walk away are each reported.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await withButton(app, browser);

  await app.open('/recipes/import#clip=javascript%3Aalert(1)');
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'bad-link' }]);

  // No answer until the test is over, so that Julia is still reading when the person gives up.
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await browser.route(/\/api\/recipe-import$/, async route => { await held; await route.abort().catch(() => {}); });
  const bookmark = await (async () => {
    await app.open('/settings/browser-button');
    return decodeURIComponent((await browser.locator('main a[href^="javascript:"]').getAttribute('href'))!);
  })();
  const sent = `/recipes/import#clip=${encodeURIComponent(`${SITE}/broth`)}&key=${bookmark.match(/"([0-9a-f]{32})"/)![1]}`;

  events.length = 0;
  await app.open(sent);
  await screen.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'stopped' }]);

  events.length = 0;
  await app.open('/settings');
  await app.open(sent);
  await expect(screen.getByRole('button', { name: 'Stop' })).toBeVisible();
  await screen.getByRole('navigation').getByRole('link', { name: 'Library' }).click();
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'left' }]);
  release();
});

test('A pasted link that never reaches the server is reported, with or without a connection.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await enter(browser);
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill(`${SITE}/broth`);

  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await expect(screen.getByRole('alert').filter({ hasText: 'Reading a link needs a connection.' })).toBeVisible();
  expect(about(events)()).toEqual([]);
  await browser.setNetwork('online');
  await expect.poll(about(events)).toEqual([{ action: 'import', outcome: 'turned-away', code: 'offline' }]);

  events.length = 0;
  await browser.route(/\/api\/recipe-import$/, route => route.abort());
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  await expect.poll(about(events)).toEqual([{ action: 'import', outcome: 'failed', code: 'request-failed' }]);
});

// The store may leave a Keep or a Save waiting long after the connection is back, so the press
// itself is reported.
test('A Keep pressed with no connection is reported once the connection is back.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await enter(browser);
  await app.open('/recipes/import');
  await screen.getByLabel(BOX).fill('Offline Broth\n\nIngredients\n3 cups water\n\nMethod\nBoil the water.');
  await screen.getByRole('button', { name: 'Read recipe' }).click();
  // Keep is not taken while Julia is still reading.
  await readingSettled(browser);

  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Keep', exact: true }).click();
  expect(about(events)()).toEqual([]);
  await browser.setNetwork('online');
  await expect.poll(() => about(events)()[0]).toEqual({ action: 'import', outcome: 'turned-away', code: 'offline' });
});

test('A Save of an edit pressed with no connection is reported once the connection is back.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  await enter(browser);
  await app.open('/recipes/new');
  await screen.getByLabel('Recipe Title').fill('Offline Toast');
  await browser.locator('textarea[name="ingredients"]').fill('2 slices bread');
  await browser.locator('textarea[name="steps"]').fill('Toast the bread.');
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await expect(screen.getByTestId('recipe-title')).toContainText('Offline Toast');
  await screen.getByRole('link', { name: 'Edit' }).click();
  await screen.getByLabel('Title').fill('Buttered Toast');
  const saves = () => events.filter((event: { action: string }) => event.action === 'save');
  events.length = 0;

  await browser.setNetwork('offline');
  await screen.getByRole('button', { name: 'Save' }).click();
  expect(saves()).toEqual([]);
  await browser.setNetwork('online');
  await expect.poll(() => saves()[0]).toEqual({ action: 'save', outcome: 'turned-away', code: 'offline' });
});

/** Opens Julia as the Chrome extension does, with its script in her page holding what it read, or nothing. browser-tests/extension.spec.ts has the extension itself. */
async function fromExtension(browser, julia: string, sent = true) {
  await browser.goto(`${SITE}/broth`);
  // As the bookmark's press: a script given as text runs from a timer.
  if (sent) await browser.evaluate(read => { setTimeout(`window.read = (${read})()`); }, READ_PAGE);
  const page = sent ? await browser.evaluate(() => new Promise(done => { setTimeout(() => done((window as any).read), 100); })) : null;
  const script = readFileSync(join(import.meta.dirname, '../../../../../chrome-extension/julia.js'), 'utf8');
  await browser.addInitScript(`{ const chrome = { runtime: { sendMessage: async () => (${JSON.stringify(page)}) } }; ${script} }`);
  await browser.goto(`${julia}/recipes/import#clip=${encodeURIComponent(`${SITE}/broth`)}&sent=one-press`);
}

test('The Chrome extension brings the open page to Julia to check.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia } = await withButton(app, browser);
  await fromExtension(browser, julia);
  await expect(screen.getByLabel('Title')).toHaveValue('Button Broth');
  await expect(screen.getByLabel('Web link')).toHaveValue(`${SITE}/broth`);
  await expect(browser).toHaveURL(`${julia}/recipes/import`);
  expect(await keptCount(browser)).toBe(0);
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'ok', code: 'page-received', ...PAGE_SENT }]);
});

test('An extension press that brings no page says so, reads nothing and is reported.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  const events = await recordRecipeEvents(browser);
  const { julia } = await withButton(app, browser);
  await fromExtension(browser, julia, false);
  await expect(screen.getByText('The page did not come across from the Send to Julia extension.', { exact: false })).toBeVisible();
  await expect(screen.getByLabel('Paste a link, or the recipe’s text')).toHaveValue(`${SITE}/broth`);
  await expect.poll(about(events)).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'nothing-sent', page: 0, jsonld: 0, found: 'no' }]);
});
