// Todd's real case: The Food Lab's Chocolate Chip Cookies on Serious Eats, which refuses Julia's server.
// The site also shows this server's browser a human check, so a saved copy of the page is served at its
// address. The extension is the one Settings offers for download, and its own scripts read the page and
// hand it over; Chrome's part, which carries the page between two tabs, is played here, because the run's
// browser has no extensions. scripts/extension.spec.ts runs the extension in Chromium itself.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { awaitReview, keepReviewed, type Steps } from '../../card-run.ts';
import { scratchDir } from '../../scratch-dir.mjs';

const LINK = 'https://www.seriouseats.com/the-food-lab-best-chocolate-chip-cookie-recipe';
const SAVED = join(homedir(), 'blocked-sites-evidence/seriouseats-food-lab-archive-20261001.html');

export default (async ({ page, base, see, say }) => {
  await page.goto(`${base}/settings/browser-button`);
  await page.getByRole('heading', { name: 'Browser button' }).waitFor();
  const download = page.getByRole('link', { name: 'Download Send to Julia' });
  const offered = await download.isVisible();
  await see('Settings offers the Send to Julia extension for Chrome', offered);
  if (!offered) return see('Serious Eats comes into Julia from the open page', false);

  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  const folder = mkdtempSync(join(scratchDir, 'julia-extension-'));
  writeFileSync(join(folder, 'extension.zip'), readFileSync(await file.path()));
  execFileSync('unzip', ['-q', 'extension.zip'], { cwd: folder });
  const script = (name: string) => readFileSync(join(folder, name), 'utf8');

  const site = await page.context().newPage();
  await site.route('**/*', route => (route.request().url() === LINK
    ? route.fulfill({ contentType: 'text/html', body: readFileSync(SAVED, 'utf8') }) : route.abort()));
  await site.goto(LINK, { waitUntil: 'domcontentloaded' });
  const read = await site.evaluate<{ url: string; html: string }>(script('read-page.js'));
  await site.close();
  say(`  NOT the live site: a saved copy of ${LINK}; the extension read ${read.html.length} characters`);

  await page.addInitScript(`{ const chrome = { runtime: { sendMessage: async () => (${JSON.stringify(read)}) } }; ${script('julia.js')} }`);
  await page.goto('about:blank');
  await page.goto(`${base}/recipes/import#clip=${encodeURIComponent(LINK)}&sent=card-run`);
  await awaitReview(page);
  const title = await page.getByLabel('Title').inputValue();
  const ingredients = (await page.getByLabel('Ingredients, one on each line').inputValue()).split('\n').filter(Boolean);
  say(`  ${title}: ${ingredients.length} ingredients`);
  await see('Serious Eats comes into Julia from the open page, to check first', /Chocolate Chip Cookie/.test(title) && ingredients.length >= 10);
  await keepReviewed(page);
  await see('The recipe is kept with its ingredients and directions',
    await page.getByText(/brown sugar/i).first().isVisible() && await page.getByText(/melt butter/i).first().isVisible());
}) satisfies Steps;
