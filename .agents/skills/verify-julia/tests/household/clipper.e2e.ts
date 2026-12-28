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
