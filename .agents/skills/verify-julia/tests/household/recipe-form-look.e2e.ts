import { readFileSync } from 'node:fs';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { fillRecipeForm } from './form';
import { TODD, resetHousehold, signIn } from './household';

// Every expected colour and font on the form is read from the design document, so
// these checks fail when the screens drift from DESIGN-LANGUAGE.md or the document
// changes. The saved recipe page is read against the Apothecary values the page
// serves, the same ones tests/vintage.e2e.ts checks.
const DESIGN = readFileSync(new URL('../../../../../docs/design/vintage/DESIGN-LANGUAGE.md', import.meta.url), 'utf8');

function designRow(label) {
  const row = DESIGN.split('\n').find(line => line.startsWith(`| **${label}`));
  if (!row) throw new Error(`DESIGN-LANGUAGE.md has no table row starting "| **${label}"`);
  return row;
}

function colour(label) {
  const hex = designRow(label).match(/`#([0-9A-Fa-f]{6})`/)[1];
  const [r, g, b] = [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

function font(label) {
  return designRow(label).split('|')[2].replaceAll('*', '').trim();
}

const PAPER = colour('Cream page background');
const BUTTON = colour('Dark green: buttons and active states');
const HEADING = colour('Forest green: headings');
const SERIF = font('Serif');
const SANS = font('Sans');
const MONO = font('Mono');

const readStyles = (browser, selectors) => browser.evaluate(entries => Object.fromEntries(entries.map(([name, selector]) => {
  const element = document.querySelector(selector);
  if (!element) return [name, null];
  const computed = getComputedStyle(element);
  return [name, {
    color: computed.color,
    background: computed.backgroundColor,
    font: computed.fontFamily.split(',')[0].replaceAll(/["']/g, '').trim(),
  }];
})), Object.entries(selectors));

test.beforeEach(async () => {
  await resetHousehold();
});

test('Enter a Recipe uses the vintage buttons, inputs and fonts', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { level: 1, name: 'Enter a Recipe' })).toBeVisible();
  await expect(screen.getByRole('heading', { name: 'Recipe Info' })).toBeVisible();

  const styles = await readStyles(browser, {
    pageHeading: 'main h1',
    sectionHeading: 'main h2',
    title: '#recipe-title',
    ingredients: 'textarea[name="ingredients"]',
    instructions: 'textarea[name="steps"]',
    save: 'button[type="submit"]',
    cancel: 'main a[href="/recipes"]',
  });
  await app.screenshot('household-enter-a-recipe');

  expect(styles).toEqual({
    pageHeading: { color: HEADING, background: 'rgba(0, 0, 0, 0)', font: SERIF },
    sectionHeading: { color: HEADING, background: 'rgba(0, 0, 0, 0)', font: SERIF },
    title: { color: 'rgb(51, 51, 51)', background: PAPER, font: SANS },
    ingredients: { color: 'rgb(51, 51, 51)', background: PAPER, font: MONO },
    instructions: { color: 'rgb(51, 51, 51)', background: PAPER, font: MONO },
    save: { color: PAPER, background: BUTTON, font: SANS },
    cancel: { color: HEADING, background: PAPER, font: SANS },
  });
});

test('a recipe written in the form reads back in Apothecary type', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/recipes/new');
  await expect(screen.getByRole('heading', { name: 'Enter a Recipe' })).toBeVisible();
  await fillRecipeForm(screen, { title: 'Coq au Vin', ingredients: '1 chicken\n12 shallots', steps: 'Brown the bird.\nSimmer.' });
  await screen.getByRole('button', { name: 'Save Recipe' }).click();
  await browser.waitForURL(/\/recipes\/(?!new$)[^/]+$/);
  await expect(screen.getByTestId('recipe-title')).toBeVisible();

  const styles = await readStyles(browser, {
    title: '[data-testid="recipe-title"]',
    section: '#ingredients-heading',
    ingredientRow: '[data-testid="recipe-ingredients"] span',
    instruction: '[data-testid="recipe-steps"] span',
    backLink: 'main a[href="/recipes"]',
  });
  const reading = {
    shallots: await screen.getByText('12 shallots').isVisible(),
    step: await screen.getByText('Brown the bird.').isVisible(),
  };
  await app.screenshot('household-written-recipe');

  expect({ styles, reading }).toEqual({
    styles: {
      title: { color: 'rgb(46, 33, 25)', background: 'rgba(0, 0, 0, 0)', font: 'IM Fell English' },
      section: { color: 'rgb(102, 114, 83)', background: 'rgba(0, 0, 0, 0)', font: 'IM Fell English SC' },
      ingredientRow: { color: 'rgb(46, 33, 25)', background: 'rgba(0, 0, 0, 0)', font: 'Libre Caslon Text' },
      instruction: { color: 'rgb(46, 33, 25)', background: 'rgba(0, 0, 0, 0)', font: 'Libre Caslon Text' },
      backLink: { color: 'rgb(90, 62, 46)', background: 'rgba(0, 0, 0, 0)', font: 'IM Fell English SC' },
    },
    reading: { shallots: true, step: true },
  });
});
