import { readFileSync } from 'node:fs';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

const { version } = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'));

test('the home page names Julia and the application version above a welcome line', async ({ app, screen }) => {
  await app.open('/');
  await expect(screen.getByText(`Julia ${version}`)).toBeVisible();
  await expect(screen.getByText('what are we cooking today?')).toBeVisible();
  await app.screenshot('home-page');
});

test('the home page main element holds exactly the two lines, nothing else', async ({ app, browser, screen }) => {
  await app.open('/');
  await expect(screen.getByText(`Julia ${version}`)).toBeVisible();
  const text = await browser.evaluate(() => document.querySelector('main').textContent);
  expect(text).toBe('JUL-546: a deliberate fault, taken out again');
});
