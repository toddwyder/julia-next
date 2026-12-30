// The list run in a real Chromium, on made-up sites.
//
//   pnpm exec playwright test scripts/list-run/list-run.spec.ts
//
// Chrome's own question about the sites cannot be answered by a test, so the copy tested is allowed
// them from the start. The real Samsung Food and recipe sites are not covered here.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

import { listRunFiles, type Queue } from './pack.ts';

const recipe = (name: string, more = '') => `<!doctype html><title>${name}</title><script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe', name, recipeIngredient: ['1 onion'], recipeInstructions: [{ '@type': 'HowToSection', itemListElement: [{ '@type': 'HowToStep', text: 'Chop it.' }] }],
})}</script><h1>${name}</h1>${more}`;
const ids = Array.from({ length: 30 }, (_, at) => `1070${String(at).padStart(30, 'a')}`);
// Ten recipes at a time, as the page is scrolled to its end.
const SAVED = `<!doctype html><title>Saved</title><a href="/recipes/categories">Categories</a><main></main><script>
  const ids = ${JSON.stringify(ids)}; let shown = 0;
  const more = () => { for (const id of ids.slice(shown, shown += 10)) document.querySelector('main').insertAdjacentHTML('beforeend', '<p style="height:300px"><a href="/recipes/' + id + '?from=box">x</a></p>'); };
  more(); new IntersectionObserver(seen => { if (seen.some(one => one.isIntersecting)) more(); }).observe(document.body.appendChild(Object.assign(document.createElement('footer'), { textContent: 'end' })));
</script>`;

type Answer = { status?: number; body?: string; to?: string; lostOnce?: true };
const SITES: Record<string, Answer> = {
  'http://box.example/recipe-box': { body: SAVED },
  'http://check.example/1': { status: 403, body: '<title>Just a moment...</title><div id="challenge-form">Verify you are human</div>' },
  'http://refuse.example/1': { status: 403, body: '<title>Sorry</title>' },
  'http://wall.example/1': { body: '<title>Stew</title><p>Log in to view the recipe</p>' },
  'http://cut.example/1': { body: recipe('Slaw', '<p>... and more. Sign up for full access to all ingredients and instructions.</p>') },
  'http://gone.example/1': { status: 404, body: '<title>Not found</title>' },
  'http://plain.example/2': { lostOnce: true },
  'http://plain.example/1': { body: '<title>News</title><h1>News</h1>' },
  'http://moved.example/1': { to: 'http://elsewhere.example/1' },
  'http://elsewhere.example/1': { body: recipe('Elsewhere') },
};
const GAP_MS = 2000;

let context: BrowserContext;
let asked: { url: string; at: number }[];
let lost: Set<string>;
test.beforeEach(() => { asked = []; lost = new Set(); });
test.afterEach(() => context?.close());

const queueOf = (urls: string[]): Queue => ({
  savedList: 'http://box.example/recipe-box', gapMs: GAP_MS, firstPages: 2,
  sites: [...new Set(['http://box.example', ...urls].map(url => `*://*.${new URL(url).hostname}/*`))],
  pages: urls.map(url => ({ id: url, title: url, url })),
});

/** Starts Chromium with the extension and gives its list page, which opens by itself. */
async function open(queue: Queue, answers: Record<string, Answer> = SITES): Promise<Page> {
  const folder = test.info().outputPath('extension');
  mkdirSync(folder, { recursive: true });
  for (const [name, data] of Object.entries(listRunFiles(queue, 'http://julia.example'))) writeFileSync(join(folder, name), data);
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: queue.sites }));
  context = await chromium.launchPersistentContext(test.info().outputPath('profile'), { channel: 'chromium', args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`] });
  await context.route(/^https?:/, route => {
    const url = route.request().url();
    if (route.request().resourceType() !== 'document') return route.abort();
    const { status = 200, body = recipe('Soup'), to, lostOnce } = answers[url] ?? {};
    if (lostOnce && !lost.has(url)) { lost.add(url); return route.abort('internetdisconnected'); }
    asked.push({ url, at: Date.now() });
    return to ? route.fulfill({ status: 302, headers: { location: to } }) : route.fulfill({ status, contentType: 'text/html', body });
  });
  const isList = (page: Page) => page.url().endsWith('/list.html');
  await expect.poll(() => context.pages().some(isList), { timeout: 20_000 }).toBe(true);
  return context.pages().find(isList)!;
}
const FILE_WORDS = 'The file julia-recipes.json is in your Downloads folder. Attach that file to the T3 conversation.';
/** The list page, opened afresh in place of the one there is. */
async function openedAgain(list: Page): Promise<Page> {
  const again = await context.newPage();
  await again.goto(list.url());
  await list.close();
  return again;
}
async function finished(list: Page) {
  const download = await list.waitForEvent('download', { timeout: 200_000 });
  expect(download.suggestedFilename()).toBe('julia-recipes.json');
  return JSON.parse(readFileSync(await download.path(), 'utf8')) as { savedList: { status: string; links: string[] }; pages: { id: string; asked: string; status: string; jsonLd?: { name: string }[] }[] };
}
const outcomes = (file: Awaited<ReturnType<typeof finished>>) => Object.fromEntries(file.pages.map(page => [page.asked.replace('http://', ''), page.status]));

test('the run reads the saved list, then page after page, and leaves a site at its first no', async () => {
  test.setTimeout(240_000);
  const sites = ['check', 'refuse', 'wall', 'cut', 'gone', 'plain', 'moved'];
  const queue = queueOf(['http://wine.example/1', 'http://wine.example/2', ...sites.flatMap(site => [`http://${site}.example/1`, `http://${site}.example/2`])]);
  const list = await open(queue);
  const [file] = await Promise.all([finished(list), list.getByRole('button', { name: 'Start' }).click()]);

  expect(file.savedList.status).toBe('found');
  expect(file.savedList.links.sort()).toEqual(ids.map(id => `http://box.example/recipes/${id}`).sort());
  expect(outcomes(file)).toEqual({
    'wine.example/1': 'found', 'wine.example/2': 'found',
    'check.example/1': 'human-check', 'check.example/2': 'not-asked',
    'refuse.example/1': 'refused', 'refuse.example/2': 'not-asked',
    'wall.example/1': 'sign-in-wall', 'wall.example/2': 'not-asked',
    'cut.example/1': 'cut-off', 'cut.example/2': 'not-asked',
    'gone.example/1': 'not-found', 'gone.example/2': 'found',
    'plain.example/1': 'no-recipe', 'plain.example/2': 'found',
    'moved.example/1': 'left-site', 'moved.example/2': 'not-asked',
  });
  expect(file.pages[0].jsonLd?.[0].name).toBe('Soup');
  // Nothing was asked for that is reported as not asked, and nothing of Julia's.
  const urls = asked.map(({ url }) => url);
  expect(urls.filter(url => url !== 'http://elsewhere.example/1')).toEqual(['http://box.example/recipe-box', ...file.pages.filter(page => page.status !== 'not-asked').map(page => page.asked)]);
  const pages = asked.filter(({ url }) => !url.includes('elsewhere') && !url.includes('box'));
  for (const [at, one] of pages.slice(1).entries()) expect(one.at - pages[at].at).toBeGreaterThan(GAP_MS);
  await expect(list.getByRole('status')).toContainText('Finished.');
  await expect(list.getByRole('status')).toContainText(FILE_WORDS);
  const again = await openedAgain(list);
  await expect(again.getByRole('status')).toContainText(`Finished. 4 recipes read. ${FILE_WORDS}`);
});

test('one of the first pages not coming through whole stops the run', async () => {
  test.setTimeout(120_000);
  const list = await open(queueOf(['http://wine.example/1', 'http://refuse.example/1', 'http://later.example/1']));
  const [file] = await Promise.all([finished(list), list.getByRole('button', { name: 'Start' }).click()]);
  expect(outcomes(file)).toEqual({ 'wine.example/1': 'found', 'refuse.example/1': 'refused', 'later.example/1': 'not-asked' });
  await expect(list.getByRole('status')).toContainText('Stopped early');
  await expect(list.getByRole('status')).toContainText(FILE_WORDS);
  const again = await openedAgain(list);
  await expect(again.getByRole('status')).toContainText('Stopped early');
  await expect(again.getByRole('status')).toContainText(FILE_WORDS);
});

test('two recipes from one address are read in one visit, and both are answered', async () => {
  test.setTimeout(120_000);
  const queue = queueOf(['http://wine.example/1', 'http://wine.example/2']);
  queue.pages[0].also = ['the-other'];
  const list = await open(queue);
  const [file] = await Promise.all([finished(list), list.getByRole('button', { name: 'Start' }).click()]);
  expect(file.pages.map(({ id, asked: url, status, jsonLd }) => [id, url, status, jsonLd?.[0].name])).toEqual([
    ['http://wine.example/1', 'http://wine.example/1', 'found', 'Soup'],
    ['the-other', 'http://wine.example/1', 'found', 'Soup'],
    ['http://wine.example/2', 'http://wine.example/2', 'found', 'Soup'],
  ]);
  expect(asked.filter(({ url }) => url === 'http://wine.example/1')).toHaveLength(1);
});

test('before Start it says how long it takes, and that the tab stays open and in front', async () => {
  const queue = { ...queueOf(Array.from({ length: 215 }, (_, at) => `http://wine.example/${at}`)), gapMs: 10_000 };
  const list = await open(queue);
  await expect(list.getByRole('status')).toContainText('This will take about 50 minutes. Keep this tab open and in front.');
});

test('while it runs it counts the pages done, and no time for a site it has left', async () => {
  test.setTimeout(120_000);
  const refused = Array.from({ length: 100 }, (_, at) => `http://refuse.example/${at + 1}`);
  const list = await open(queueOf(['http://wine.example/1', 'http://wine.example/2', ...refused, 'http://wine.example/3', 'http://wine.example/4']));
  await expect(list.getByRole('status')).toContainText('about 10 minutes');
  await list.getByRole('button', { name: 'Start' }).click();
  await expect(list.getByRole('status')).toContainText('0 of up to 104 pages done, about 10 minutes left.', { timeout: 60_000 });
  await expect(list.getByRole('status')).toContainText('3 of up to 104 pages done, less than a minute left.', { timeout: 60_000 });
  await expect(list.getByRole('status')).toContainText('If Chrome closes, this carries on when it opens again.');
});

test('a run cut short by Chrome closing carries on by itself, and reads nothing twice', async () => {
  test.setTimeout(240_000);
  const queue = queueOf([1, 2, 3, 4, 5].map(at => `http://wine.example/${at}`));
  const list = await open(queue);
  await list.getByRole('button', { name: 'Start' }).click();
  await expect(list.getByRole('status')).toContainText('2 of up to 5 pages done, less than a minute left.', { timeout: 120_000 });
  await context.close();
  const before = asked.map(({ url }) => url);
  asked = [];

  const again = await open(queue);
  const file = await finished(again);
  expect(new Set(Object.values(outcomes(file)))).toEqual(new Set(['found']));
  expect(asked.map(({ url }) => url)).toEqual(queue.pages.map(({ url }) => url).slice(2));
  expect(before).toContain('http://wine.example/2');
});
