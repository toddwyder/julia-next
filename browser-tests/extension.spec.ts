// The Send to Julia extension in a real Chromium, from the page it is pressed on to Julia's review
// screen, against the demonstration library. The e2e engine cannot load an extension.
//
//   pnpm exec playwright test browser-tests/extension.spec.ts
//
// `EXTENSION_PAGE` names a saved copy of a recipe page to press it on instead of the made-up one,
// and `EXTENSION_ADDRESS` the address to show it at. `EXTENSION_SHOTS` also shoots the Settings page.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Worker } from '@playwright/test';

import { extensionFiles } from '../scripts/pack-extension.ts';

declare const chrome: any;

const root = resolve(import.meta.dirname, '..');
const ADDRESS = process.env.EXTENSION_ADDRESS ?? 'https://kitchen.example/broth';
const SITE = new URL(ADDRESS).origin;
const PAGE = process.env.EXTENSION_PAGE ? readFileSync(process.env.EXTENSION_PAGE, 'utf8') : `<!doctype html><title>Kitchen</title>
<h1>Button Broth</h1><h2>Ingredients</h2><ul><li>3 cups water</li><li>1 teaspoon salt</li></ul>
<h2>Method</h2><ol><li>Boil the water.</li><li>Add the salt.</li></ol>`;
// Everything a site can do to cut off a bookmark: its tab is kept apart and no script of ours may run in it.
const STRICT = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Content-Security-Policy': "script-src 'none'; connect-src 'none'" };

let server: ChildProcess;
let context: BrowserContext;
let worker: Worker;
let julia = '';

test.beforeAll(async () => {
  const info = test.info();
  test.setTimeout(300_000);
  const port = await new Promise<number>(done => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address() as { port: number };
      probe.close(() => done(free));
    });
  });
  julia = `http://127.0.0.1:${port}`;
  server = spawn('pnpm', ['exec', 'next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, detached: true, stdio: 'ignore',
    env: { ...process.env, JULIA_PREVIEW_DEMO: '1', NEXT_PUBLIC_FIREBASE_EMULATOR: '1', JULIA_AI_READ_FAKE: '1', GEMINI_API_KEY: '' },
  });
  await expect.poll(() => fetch(`${julia}/recipes/import`).then(answer => answer.ok, () => false), { timeout: 240_000 }).toBe(true);

  const folder = info.outputPath('extension');
  mkdirSync(folder, { recursive: true });
  for (const [name, data] of Object.entries(extensionFiles(julia))) writeFileSync(join(folder, name), data);
  // Chrome gives the extension a tab when a person presses the button, which a test cannot do.
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: [`${SITE}/*`] }));
  context = await chromium.launchPersistentContext(info.outputPath('profile'), {
    channel: 'chromium', args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
  });
  await context.route(`${SITE}/**`, route => route.request().resourceType() === 'document'
    ? route.fulfill({ contentType: 'text/html', headers: STRICT, body: PAGE }) : route.abort());
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
});

test.afterAll(async () => {
  await context?.close();
  if (server?.pid) process.kill(-server.pid);
});

test('pressing the extension brings the open page to Julia to check, past a site that stops bookmarks', async () => {
  test.setTimeout(180_000);
  const page = await context.newPage();
  await page.goto(ADDRESS);
  const [review] = await Promise.all([context.waitForEvent('page'), worker.evaluate(async address => {
    const [tab] = await chrome.tabs.query({ url: `${address}*` });
    chrome.action.onClicked.dispatch(tab);
  }, ADDRESS)]);
  await expect(review.getByRole('heading', { name: 'Check the recipe' })).toBeVisible({ timeout: 120_000 });
  expect(review.url()).toBe(`${julia}/recipes/import`);
  await expect(review.getByLabel('Web link')).toHaveValue(ADDRESS);
  const read = { title: await review.getByLabel('Title').inputValue(), ingredients: await review.getByLabel('Ingredients, one on each line').inputValue() };
  if (process.env.EXTENSION_PAGE) console.log(read);
  else expect(read).toEqual({ title: 'Button Broth', ingredients: '3 cups water\n1 teaspoon salt' });
  if (process.env.EXTENSION_SHOTS) {
    const settings = await context.newPage();
    await settings.goto(`${julia}/settings/browser-button`);
    await settings.screenshot({ path: test.info().outputPath('settings.png'), fullPage: true });
  }
  await review.screenshot({ path: test.info().outputPath('review.png'), fullPage: true });
});

test('a link that says it is from the extension, with no page behind it, is not read', async () => {
  test.setTimeout(180_000);
  const page = await context.newPage();
  let asked = 0;
  await page.route('**/api/recipe-import', route => { asked += 1; return route.abort(); });
  await page.goto(`${julia}/recipes/import#clip=${encodeURIComponent(ADDRESS)}&sent=made-up`);
  await expect(page.getByText('The page did not come across from the Send to Julia extension.', { exact: false })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('Paste a link, or the recipe’s text')).toHaveValue(ADDRESS);
  expect(asked).toBe(0);
});
