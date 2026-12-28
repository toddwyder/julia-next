import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BOX, emptyLibrary, enter, keep, keptCount } from '../decisions/library';
import { recordRecipeEvents } from './household';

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
const about = (events: { action: string }[]) => () => events.filter(event => ['clip', 'import'].includes(event.action));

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
    { action: 'clip', outcome: 'ok', code: 'page-received' },
    { action: 'import', outcome: 'ok' },
    { action: 'clip', outcome: 'ok', code: 'already-kept' },
    { action: 'clip', outcome: 'ok', code: 'page-received' },
  ]);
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

  // No recipe on the page, so the link is read, and there is none to find at this one.
  await pressOn('/news');
  await expect(screen.getByText('Julia found no page at that link', { exact: false })).toBeVisible();

  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"status":"failed"}' }));
  await pressOn('/broth');
  await expect(screen.getByText('Julia could not read that link just now', { exact: false })).toBeVisible();

  // An answer the review screen cannot draw.
  await browser.unroute(/\/api\/recipe-import$/);
  await browser.route(/\/api\/recipe-import$/, route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"recipe","draft":{}}' }));
  await pressOn('/broth');
  await expect(screen.getByText('This screen stopped working', { exact: false })).toBeVisible();

  await expect.poll(about(events)).toEqual([
    { action: 'clip', outcome: 'turned-away', code: 'not-found' },
    { action: 'clip', outcome: 'failed', code: 'failed' },
    { action: 'clip', outcome: 'ok', code: 'page-received' },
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
