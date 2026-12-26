import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { TODD, resetHousehold, signIn } from './household';

const NAV = 'header nav[aria-label="Main"]';

test.beforeEach(async () => {
  await resetHousehold();
});

/** The toolbar as laid out: what is current, what Settings looks like, and whether it all fits. */
const toolbar = browser => browser.evaluate(selector => {
  const links = [...document.querySelectorAll<HTMLElement>(`${selector} > *`)];
  const boxes = links.map(link => link.getBoundingClientRect());
  const commands = [...document.querySelectorAll<HTMLElement>('header > div a')]
    .map(link => link.getBoundingClientRect()).filter(box => box.width > 0);
  const all = [...boxes, ...commands];
  const look = (name: string) => {
    const style = getComputedStyle(links.find(link => link.textContent === name)!);
    return [style.fontFamily, style.fontSize, style.fontVariant, style.color, style.minHeight];
  };
  return {
    current: links.filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent),
    matchesLibrary: JSON.stringify(look('Settings')) === JSON.stringify(look('Library')),
    offScreen: all.filter(box => box.left < 0 || box.right > innerWidth).length,
    overlaps: all.filter((a, i) => all.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length,
    sideways: document.documentElement.scrollWidth - innerWidth,
  };
}, NAV);

const FITS = { matchesLibrary: true, offScreen: 0, overlaps: 0, sideways: 0 };

for (const width of [360, 390, 901, 1024, 1440]) {
  test(`Settings on the toolbar leads to Icons to make and back at ${width}px`, { tags: ['household'] }, async ({ app, browser, screen }) => {
    await signIn(browser, TODD);
    await browser.setViewport({ width, height: 900 });
    await app.open('/recipes');
    const settings = browser.locator(`${NAV} a:text-is("Settings")`);
    await expect(settings).toBeVisible();
    await expect(browser.locator('section[aria-label="Recipe library"]')).toBeVisible();
    await expect(browser.locator('main a[href="/icons-todo"]')).toHaveCount(0);
    expect(await toolbar(browser)).toEqual({ current: ['Library'], ...FITS });
    await app.screenshot(`toolbar-${width}`);

    await settings.click();
    await browser.waitForURL(/\/settings$/);
    await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(screen.getByText('Ingredients that got the basket, so the icons can be made')).toBeVisible();
    expect(await toolbar(browser)).toEqual({ current: ['Settings'], ...FITS });
    await app.screenshot(`settings-${width}`);

    await screen.getByRole('link', { name: 'Icons to make' }).click();
    await browser.waitForURL(/\/icons-todo$/);
    await expect(screen.getByRole('heading', { name: 'Icons to make' })).toBeVisible();
    await expect(screen.getByText('No icons are missing from the recipes the AI has read.')).toBeVisible();
    expect(await toolbar(browser)).toEqual({ current: ['Settings'], ...FITS });
    await app.screenshot(`icons-to-make-${width}`);

    await browser.locator('main a:text-is("← Settings")').click();
    await browser.waitForURL(/\/settings$/);
  });
}

test('signed out, Settings is on the toolbar and asks for the same sign-in as the Library', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await browser.locator(`${NAV} a:text-is("Settings")`).click();
  await browser.waitForURL(/\/settings$/);
  await expect(browser.locator('main p:visible:text-is("The recipe library is private to the household.")')).toBeVisible();
  await expect(screen.getByRole('link', { name: 'Icons to make' })).toHaveCount(0);
});
