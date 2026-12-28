import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { BOX, emptyLibrary, enter, keep, keptCount } from '../decisions/library';

// A site on another origin than Julia. The browser answers for it, so nothing is
// there for Julia's server to fetch: a recipe on screen came from the page sent.
const SITE = 'https://kitchen.example';
const PAGE = `<!doctype html><title>Kitchen</title><style>.consent { display: none }</style>
<div class="consent"><h1>We value your privacy</h1></div><h1>Button Broth</h1>
<h2>Ingredients</h2><ul><li>3 cups water</li><li>1 teaspoon salt</li></ul>
<h2>Method</h2><ol><li>Boil the water.</li><li>Add the salt.</li></ol>`;

test.beforeEach(emptyLibrary);

test('The browser button sends the open page to Julia to check and keep, and says when it is already kept.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await browser.route(/^https:\/\/kitchen\.example\//, route => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
  await app.open('/settings/browser-button');
  const bookmark = await browser.locator('main a[href^="javascript:"]').getAttribute('href');
  const julia = await browser.evaluate(() => location.origin);
  const press = () => browser.waitForPopup(() => browser.evaluate(code => { setTimeout(code); }, decodeURIComponent(bookmark!.slice('javascript:'.length))));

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
});

test('A site that opens Julia without the button from this browser is not heard, and is not told she is there.', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await enter(browser);
  await browser.route(/^https:\/\/kitchen\.example\//, route => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));
  await app.open('/settings/browser-button');
  await expect(browser.locator('main a[href^="javascript:"]')).toBeVisible();
  const julia = await browser.evaluate(() => location.origin);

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
});
