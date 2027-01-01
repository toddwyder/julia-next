import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';

import { readBrowserPage } from './browser-page.ts';
import { fetchRecipePage } from './fetch-recipe-page.ts';
import { importLog, spacesEvent } from './import-events.ts';
import { readRecipePage, readRecipeText, withLostSpaces } from './lost-space.ts';
import { parseRecipeEvent } from './recipe-events.ts';
import { scaleLine } from './scale.ts';

const INGREDIENTS = ['11/2 cups flour', '11⁄2 teaspoons baking powder', '2 eggs'];
const STEPS = ['Heat the milk.', 'Add 11/2 cups milk and mix.'];
const RIGHT = {
  ingredients: '1 1/2 cups flour\n1 1/2 teaspoons baking powder\n2 eggs',
  steps: 'Heat the milk.\nAdd 1 1/2 cups milk and mix.',
  lostSpaces: 3,
};

const data = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Pancakes', recipeIngredient: INGREDIENTS, recipeInstructions: STEPS.map(text => ({ '@type': 'HowToStep', text })) });
const PUBLISHED = `<html><head><script type="application/ld+json">${data}</script></head><body></body></html>`;
const WORDS = `Pancakes\nIngredients\n${INGREDIENTS.join('\n')}\nMethod\n${STEPS.join('\n')}`;
const PLAIN = `<html><body><h1>Pancakes</h1><h2>Ingredients</h2><ul>${INGREDIENTS.map(line => `<li>${line}</li>`).join('')}</ul><h2>Method</h2>${STEPS.map(line => `<p>${line}</p>`).join('')}</body></html>`;

function right(draft: { ingredients?: string; steps?: string; lostSpaces?: number } | undefined) {
  assert.deepEqual({ ingredients: draft?.ingredients, steps: draft?.steps, lostSpaces: draft?.lostSpaces }, RIGHT);
}

test('pasted text', () => right(readRecipeText(WORDS)));

test('a page’s recipe data', () => {
  const read = readRecipePage(PUBLISHED, 'https://example.com/pancakes');
  assert.equal(read.kind, 'recipe');
  if (read.kind === 'recipe') right(read.draft);
});

test('a page the browser sent, by its recipe data and by its words', () => {
  for (const html of [PUBLISHED, PLAIN]) right(readBrowserPage({ url: 'https://example.com/pancakes', html }).draft);
});

test('a link', async () => {
  const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(PUBLISHED)).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as { port: number };
    right((await fetchRecipePage(`http://127.0.0.1:${port}/pancakes`, { allowLocalPages: true })).draft);
  } finally {
    server.close();
  }
});

test('nothing reads a recipe around the repair', () => {
  const around = ['app', 'lib'].flatMap(folder => readdirSync(folder, { recursive: true, encoding: 'utf8' }).map(file => join(folder, file)))
    .filter(file => /\.[jt]sx?$/.test(file) && !/\.test\./.test(file) && file !== 'lib/lost-space.ts')
    .filter(file => /import\s*\{[^}]*\breadRecipe(?:Text|Page)\b[^}]*\}\s*from\s*['"][^'"]*recipe-import/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(around, []);
});

test('the repaired amount doubles to the right one', () => {
  assert.equal(scaleLine(readRecipeText(WORDS).ingredients.split('\n')[0], 2), '3 cups flour');
});

const draft = (ingredients: string, steps = '') => withLostSpaces({ ...readRecipeText(''), ingredients, steps });

test('only a whole number run into a kitchen fraction is split', () => {
  for (const [lost, meant] of [['11/2', '1 1/2'], ['31/4', '3 1/4'], ['12/3', '1 2/3'], ['101/2', '10 1/2'], ['23⁄4', '2 3/4'], ['17/8', '1 7/8']]) {
    assert.equal(draft(`${lost} cups flour`).ingredients, `${meant} cups flour`, lost);
  }
  assert.equal(draft('a 11/2-inch piece, 11/2 to 2 cups').ingredients, 'a 1 1/2-inch piece, 1 1/2 to 2 cups');
  for (const kept of ['1/2 cup', '3/4 cup', '15/16 inch', '1⁄2 cup', '5/4 cups', '10/4 cups', '80/20 beef', '11/5 cups', '1 1/2 cups',
    '1.11/2 cups', '11/2/2026', 'https://example.com/11/2', 'www.example.com/a?b=11/2']) {
    assert.equal(draft(kept).ingredients, kept);
    assert.equal(draft(kept).lostSpaces, undefined, kept);
  }
});

test('every top and bottom number: split only into a fraction in its lowest terms', () => {
  const kitchen = ['1/2', '1/3', '2/3', '1/4', '3/4', '1/8', '3/8', '5/8', '7/8'];
  for (let top = 0; top <= 9; top += 1) {
    for (let bottom = 0; bottom <= 16; bottom += 1) {
      for (const slash of ['/', '⁄']) {
        for (const whole of ['1', '3', '10']) {
          const lost = `${whole}${top}${slash}${bottom}`;
          const meant = kitchen.includes(`${top}/${bottom}`) ? `${whole} ${top}/${bottom}` : lost;
          assert.equal(draft(`${lost} cups flour`).ingredients, `${meant} cups flour`, lost);
          assert.equal(draft('', `Add ${lost} cups flour.`).steps, `Add ${meant} cups flour.`, lost);
        }
      }
    }
  }
});

test('in a step only an amount with a measure is repaired, so a date stays', () => {
  const steps = 'Best made before 12/3. Simmer 11/2 hours, then add 11/2 to 2 cups stock. See https://example.com/11/2 cups';
  assert.equal(draft('', steps).steps, 'Best made before 12/3. Simmer 1 1/2 hours, then add 1 1/2 to 2 cups stock. See https://example.com/11/2 cups');
});

test('the import is logged with how many were put back, as a number only', () => {
  assert.equal(importLog({ status: 'recipe', draft: readRecipeText(WORDS) }, 5).lostSpaces, 3);
  assert.equal('lostSpaces' in importLog({ status: 'recipe', draft: readRecipeText('2 cups flour\n1 egg') }, 5), false);
  assert.deepEqual(parseRecipeEvent(spacesEvent(3)), { action: 'import', outcome: 'ok', code: 'lost-space', count: 3 });
});
