import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

// The previews and the local demo server both serve the synthetic Apothecary
// library: fourteen read-only samples and no sign-in. Import adds to it in this
// browser alone (tests/import.e2e.ts).
const ENTRIES = 'ul[aria-label="Recipes"] > li';
const ingredient = (browser, id) => browser.locator(`[data-testid="recipe-ingredients"] [data-ingredient-id="${id}"]`);
const portion = (browser, step, id) => browser.locator(`[data-step-id="${step}"] [data-ingredient-id="${id}"]`);

test('the demo library lists fourteen synthetic recipes', async ({ app, browser }) => {
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await expect(browser.locator(ENTRIES).first()).toContainText('Braised Leeks');
  await expect(browser.locator(ENTRIES).getByText('Synthetic')).toHaveCount(14);
  await app.screenshot('apothecary-library');
});

test('browsing the demo library writes nothing to the household library', async ({ app, browser, screen }) => {
  const writes = [];
  await browser.route(/.*/, async route => {
    const { url } = route.request;
    if (url.includes('.googleapis.com') || url.includes('/google.firestore.') || url.includes('/v1/projects/') || url.includes('/api/recipe-events')) writes.push(url);
    await route.fallback();
  });

  await app.open('/');
  await browser.evaluate(() => localStorage.setItem('julia.recipes.v1', JSON.stringify({ version: 1, recipes: [{ id: 'legacy', title: 'Keep me' }] })));
  const legacy = await browser.evaluate(() => localStorage.getItem('julia.recipes.v1'));
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await app.open('/recipes/new');
  await screen.getByRole('heading', 'Preview only').waitFor();
  const previewHeading = await screen.getByRole('heading', 'Preview only').isVisible();
  const form = await screen.getByRole('form').count();
  const titleField = await screen.getByLabel('Recipe Title').count();
  const stored = await browser.evaluate(() => localStorage.getItem('julia.recipes.v1'));

  expect(previewHeading).toBe(true);
  expect(form).toBe(0);
  expect(titleField).toBe(0);
  expect(stored).toBe(legacy);
  expect(writes).toEqual([]);
});

test('typing in search narrows the demo library to matching titles', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await screen.getByLabel('Search your collection').pressSequentially('Cucumber');
  await expect(browser.locator(ENTRIES)).toHaveCount(1);
  await expect(browser.locator(ENTRIES).first()).toContainText('Cucumber Crunch Salad');
  await expect(screen.getByText('Recently opened')).toHaveCount(0);
  await app.screenshot('apothecary-search');
});

test('search also matches an ingredient', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await screen.getByLabel('Search your collection').fill('tahini');
  await expect(browser.locator(ENTRIES).first()).toContainText('Brussels');
});

test('a search with no matches shows the empty state', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await screen.getByLabel('Search your collection').fill('nothing matches this');
  await expect(browser.locator(ENTRIES)).toHaveCount(0);
  await expect(screen.getByText("I couldn't find that in my library.")).toBeVisible();
  await app.screenshot('apothecary-search-empty');
});

test('the under thirty minutes switch filters the library and its letter anchors', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await expect(browser.locator(ENTRIES)).toHaveCount(14);
  await screen.getByRole('switch', 'Under 30 minutes').check();
  await expect(browser.locator(ENTRIES)).toHaveCount(5);
  await expect(screen.getByRole('link', 'Jump to B')).toHaveCount(0);
  await app.screenshot('apothecary-under-thirty-minutes');
});

test('a letter anchor jumps to that group', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await screen.getByRole('link', 'Jump to H').tap();
  await expect(browser).toHaveURL(/#letter-H$/);
  await expect(browser.locator('#letter-H')).toBeVisible();
});

test('a recipe opened from the library appears under Recently opened', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  await screen.getByRole('link', 'Jump to H').tap();
  await screen.getByRole('link', 'Homemade Artisan Crackers').tap();
  await expect(screen.getByTestId('recipe-title')).toHaveText('Homemade Artisan Crackers');
  await screen.getByRole('link', '← Library').tap();

  const recent = browser.locator('details');
  await expect(recent.getByRole('link', 'Homemade Artisan Crackers')).toBeVisible();
  await app.screenshot('apothecary-recently-opened');
  await browser.locator('details summary').tap();
  await expect(recent.getByRole('link', 'Homemade Artisan Crackers')).toBeHidden();
  await browser.reload();
  await expect(recent.getByRole('link', 'Homemade Artisan Crackers')).toBeVisible();
});

test('until a size or a unit is chosen every ingredient amount is shown as written', async ({ app, browser, screen }) => {
  await app.open('/recipes/demo-crackers');
  await expect(ingredient(browser, 'flour')).toContainText('2 cups');
  await expect(ingredient(browser, 'water')).toContainText('⅔ cup');
  await expect(ingredient(browser, 'water')).toContainText('⅔ cup Water');
  // An amount in words goes where a cook says it.
  await expect(ingredient(browser, 'dusting')).toContainText('a little Flour for rolling');
  await expect(ingredient(browser, 'topping')).toContainText('Flaky sea salt to taste');
  await expect(screen.getByText('Serves 4')).toBeVisible();
  await expect(screen.getByRole('button', 'More servings')).toBeVisible();
  await expect(screen.getByRole('button', 'Original')).toHaveCount(1);
  await expect(screen.getByRole('button', 'As written')).toHaveAttribute('aria-pressed', 'true');
  const baskets = browser.locator('[data-testid="recipe-ingredients"] img');
  const count = await baskets.count();
  const everyBasket = await browser.evaluate(() => [...document.querySelectorAll('[data-testid="recipe-ingredients"] img')]
    .every(image => image.getAttribute('src') === '/apothecary/basket.png'));
  await app.screenshot('apothecary-recipe-ingredients');

  expect(count).toBe(11);
  expect(everyBasket).toBe(true);
});

test('each step lists its own share of an ingredient', async ({ app, browser, screen }) => {
  await app.open('/recipes/demo-crackers');
  await expect(portion(browser, 'mix', 'oil')).toContainText('2 tbsp');
  await expect(portion(browser, 'roll', 'oil')).toContainText('1 tbsp');
  await expect(screen.getByRole('region', 'Step 3')).toContainText('No ingredients');
  // A step's list is compact: the amount first, as the recipe screen says it, with no picture.
  await expect(portion(browser, 'mix', 'oil')).toContainText(/^2 tbsp .*oil/i);
  await expect(browser.locator('[data-testid="recipe-steps"] li img')).toHaveCount(0);
});

test('recipe prose renders its typography and characters once', async ({ app, browser, screen }) => {
  await app.open('/recipes/demo-crackers');
  await expect(screen.getByTestId('recipe-steps')).toContainText('it’s smooth & no longer sticky');
  await expect(browser.locator('main')).toContainText('café plate — crisp');
  const read = await browser.evaluate(() => document.querySelector('main').innerText);
  expect(read).not.toMatch(/&#|&amp;|&eacute;/);
});

test('the nutrition figures are labelled as estimates', async ({ app, browser }) => {
  await app.open('/recipes/demo-crackers');
  await expect(browser.locator('main')).toContainText('Score estimated');
  await expect(browser.locator('main')).toContainText('Glycemic load estimated');
});

test('the step you stop on survives a trip to the library and a reload', async ({ app, browser, screen }) => {
  await app.open('/recipes/demo-crackers');
  await screen.getByRole('region', 'Step 2').focus();
  await expect(screen.getByRole('region', 'Step 2')).toContainText('You stopped here');
  await screen.getByRole('link', '← Library').tap();
  await expect(browser.locator(ENTRIES).first()).toContainText('Braised Leeks');
  await app.open('/recipes/demo-crackers');
  await expect(screen.getByRole('region', 'Step 2')).toContainText('You stopped here');
  await browser.reload();
  await expect(screen.getByRole('region', 'Step 2')).toContainText('You stopped here');
  await app.screenshot('apothecary-stopped-step');
});

test('cook mode steps forward and back from the saved step, then leaves', async ({ app, screen }) => {
  await app.open('/recipes/demo-crackers');
  await screen.getByRole('region', 'Step 2').focus();
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 6');
  await screen.getByRole('button', 'Next').tap();
  await expect(screen.getByRole('region', 'Step 3')).toBeVisible();
  await screen.getByRole('button', 'Previous').tap();
  await expect(screen.getByRole('region', 'Step 2')).toBeVisible();
  await app.screenshot('apothecary-cook-mode');
  await screen.getByRole('button', 'Exit cooking').tap();
  await expect(screen.getByTestId('recipe-ingredients')).toBeVisible();
});

for (const width of [390, 768, 1280, 1440]) {
  test(`the library layout holds at ${width}px`, async ({ app, browser, screen }) => {
    await browser.setViewport({ width, height: 900 });
    await app.open('/recipes');
    await expect(browser.locator(ENTRIES)).toHaveCount(14);
    await browser.locator(`${width <= 900 ? 'main' : 'header'} a[href="/recipes/new"]`).waitFor({ state: 'visible' });

    const layout = await browser.evaluate(() => {
      const header = document.querySelector('header');
      const logo = header.querySelector('img').getBoundingClientRect();
      const nav = header.querySelector('nav');
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        headerHeight: getComputedStyle(header).height,
        navPosition: getComputedStyle(nav).position,
        logoRatio: logo.width / logo.height,
      };
    });
    const headerAddRecipe = await browser.locator('header a[href="/recipes/new"]').isVisible();
    const mainAddRecipe = await browser.locator('main a[href="/recipes/new"]').isVisible();

    await screen.getByRole('link', 'Homemade Artisan Crackers').tap();
    await expect(screen.getByTestId('recipe-title')).toBeVisible();
    const recipeOverflow = await browser.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await app.screenshot(`apothecary-layout-${width}`);

    expect(layout.overflow).toBeLessThanOrEqual(0);
    expect(layout.headerHeight).toBe(width <= 900 ? '76px' : '112px');
    expect(layout.logoRatio).toBeCloseTo(770 / 244, 1);
    expect(recipeOverflow).toBeLessThanOrEqual(0);
    if (width <= 900) {
      expect(layout.navPosition).toBe('fixed');
      expect(headerAddRecipe).toBe(false);
      expect(mainAddRecipe).toBe(true);
    }
  });
}

test('a destination that is not available yet says so and stays put', async ({ app, browser, screen }) => {
  await app.open('/recipes');
  const lab = screen.getByRole('button', 'Lab');
  await expect(lab).toBeDisabled();
  await lab.focus();
  await lab.press('Enter');
  const notice = screen.getByRole('status').filter({ hasText: 'Lab is not available yet.' });
  await expect(notice).toBeVisible();
  await app.screenshot('apothecary-unavailable-destination');
  await screen.getByRole('button', 'Dismiss').tap();
  await expect(notice).toHaveCount(0);
  await expect(browser).toHaveURL(/\/recipes$/);
});

test('Add recipe on a preview says it is not here and points to Import', async ({ app, browser, screen }) => {
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', 'Preview only')).toBeVisible();
  await expect(browser.locator('main')).toContainText('Import works here, and keeps recipes in this browser only.');
  await screen.getByRole('link', 'Import a recipe').tap();
  await expect(browser).toHaveURL(/\/recipes\/import$/);
});

test('no screen calls adding a recipe Manual Entry', async ({ app, browser, screen }) => {
  const shown = [];
  const read = async () => shown.push(await browser.evaluate(() => document.body.innerText));
  await app.open('/');
  await read();
  await app.open('/recipes/import');
  await screen.getByRole('heading', 'Import a recipe').waitFor();
  await read();
  await app.open('/recipes');
  await screen.getByLabel('Search your collection').fill('nothing matches this');
  await read();
  await app.open('/recipes/demo-crackers');
  await read();
  await app.open('/recipes/new');
  await screen.getByRole('heading', 'Preview only').waitFor();
  await read();
  expect(shown.filter(text => /manual entry/i.test(text))).toEqual([]);
});


test('written Cook mode from the synthetic library keeps original text and resumes without writes', async ({ app, browser, screen }) => {
  const unexpected = [];
  await browser.route(/.*/, async route => {
    const { url } = route.request;
    if (url.includes('.googleapis.com') || url.includes('/google.firestore.') || url.includes('/v1/projects/') || url.includes('/api/recipe-events')) unexpected.push(url);
    await route.fallback();
  });
  await browser.setViewport({ width: 390, height: 844 });
  await app.open('/recipes');
  await screen.getByLabel('Search your collection').fill('Lemon Herb Chickpeas');
  await expect(browser.locator(ENTRIES)).toHaveCount(1);
  await screen.getByRole('link', 'Lemon Herb Chickpeas').tap();
  await expect(screen.getByText('Synthetic recipe · Demonstration only')).toBeVisible();
  const original = await browser.evaluate(() => ({ ingredients: document.querySelector('[data-testid="recipe-ingredients"]').textContent, steps: document.querySelector('[data-testid="recipe-steps"]').textContent }));
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 1 of 3');
  await expect(screen.getByRole('region', 'Step 1')).toContainText('Drain and rinse 1 can chickpeas.');
  await expect(screen.getByRole('button', 'Previous')).toBeDisabled();
  await screen.getByRole('button', 'Next').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  await expect(screen.getByRole('region', 'Step 2')).toContainText('Whisk lemon juice (1) and 2 tbsp olive oil.');
  await expect(screen.getByRole('region', 'Step 1')).toHaveCount(0);
  await expect(screen.getByTestId('recipe-ingredients')).toBeHidden();
  await browser.locator('details summary').tap();
  await expect(screen.getByTestId('recipe-ingredients')).toBeVisible();
  expect(await browser.evaluate(() => document.querySelector('[data-testid="recipe-ingredients"]').textContent)).toBe(original.ingredients);
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  await app.screenshot('written-cook-ingredients');
  await browser.locator('details summary').tap();
  await expect(screen.getByTestId('recipe-ingredients')).toBeHidden();
  await screen.getByRole('button', 'Next').tap();
  await expect(screen.getByRole('region', 'Step 3')).toContainText('Toss with parsley and serve.');
  await expect(screen.getByRole('button', 'Next')).toBeDisabled();
  await screen.getByRole('button', 'Previous').tap();
  await expect(screen.getByRole('region', 'Step 2')).toBeVisible();
  const layout = await browser.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, size: parseFloat(getComputedStyle(document.querySelector('section[aria-current="step"] p')).fontSize) }));
  expect(layout.overflow).toBeLessThanOrEqual(0);
  expect(layout.size).toBeGreaterThanOrEqual(24);
  await app.screenshot('written-cook-phone');
  await screen.getByRole('button', 'Exit cooking').tap();
  await expect(screen.getByTestId('recipe-steps')).toBeVisible();
  expect(await browser.evaluate(() => ({ ingredients: document.querySelector('[data-testid="recipe-ingredients"]').textContent, steps: document.querySelector('[data-testid="recipe-steps"]').textContent }))).toEqual(original);
  await screen.getByRole('link', '← Library').tap();
  await expect(browser).toHaveURL(/\/recipes$/);
  await screen.getByLabel('Search your collection').fill('Lemon Herb Chickpeas');
  await screen.getByRole('link', 'Lemon Herb Chickpeas').tap();
  await expect(browser).toHaveURL(/\/recipes\/demo-written-chickpeas$/);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Lemon Herb Chickpeas');
  await expect(screen.getByRole('button', 'Start cooking')).toBeVisible();
  await browser.reload();
  await expect(browser).toHaveURL(/\/recipes\/demo-written-chickpeas$/);
  await expect(screen.getByTestId('recipe-title')).toHaveText('Lemon Herb Chickpeas');
  await expect(screen.getByRole('button', 'Start cooking')).toBeVisible();
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 2 of 3');
  await expect(screen.getByRole('region', 'Step 2')).toContainText('Whisk lemon juice (1) and 2 tbsp olive oil.');
  await app.screenshot('written-cook-resumed');
  await app.open('/recipes/demo-crackers');
  await screen.getByRole('button', 'Start cooking').tap();
  await expect(screen.getByRole('group', 'Cook mode')).toContainText('Step 1 of 6');
  expect(unexpected).toEqual([]);
});
