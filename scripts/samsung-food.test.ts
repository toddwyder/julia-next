import assert from 'node:assert/strict';
import { test } from 'node:test';

import { originalPage, readCard, recipeId, results, type Card } from './samsung-food.ts';

const page = (recipe: object) => `<html><script type="application/ld+json">{"@type":"WebSite"}</script>
<script data-x type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Dal', recipeIngredient: ['1 cup lentils'], ...recipe })}</script></html>`;

test('a recipe is named by its id, whatever follows it in the link', () => {
  assert.equal(recipeId('https://app.samsungfood.com/recipes/10ab3f?utm_source=x'), '10ab3f');
  assert.equal(recipeId('https://app.samsungfood.com/recipe-box'), null);
});

test('the original page loses the tracking and keeps what names the recipe', () => {
  assert.equal(originalPage('https://a.example/r?p=12&utm_source=whisk#top'), 'https://a.example/r?p=12');
});

test('a Samsung Food address, or no address, is no original page', () => {
  for (const none of ['https://app.samsungfood.com/u/1', 'https://my.whisk.com/x', 'javascript:alert(1)', 'not a link', undefined]) assert.equal(originalPage(none), null);
});

test('a Samsung Food page gives the title, the ingredients and the original page', () => {
  const card = readCard('1a', page({ recipeInstructions: [], author: { url: 'https://a.example/dal' } }));
  assert.deepEqual(card, { id: '1a', status: 'ok', title: 'Dal', ingredients: ['1 cup lentils'], directions: [], servings: undefined, original: 'https://a.example/dal' });
  assert.equal(readCard('1a', '<html>No recipe</html>'), null);
});

test('a recipe typed into Samsung Food is read off the page, as it was written', () => {
  const line = (alt: string) => `<a href="https://app.samsungfood.com/ingredients/x" class="s"><div class="s"><img src="x" alt="${alt}"/><div><b>225g</b><span>orzo</span></div></div></a>`;
  const card = readCard('1b', `<script type="application/ld+json">{}</script><h1 class="s">Orzo &amp; Dill</h1><h3 class="s">Ingredients</h3><p class="s">4 servings</p>
    ${line('1/2 lb (225g) Orzo pasta')}<span class="s"><div class="s"><div class="s"><div><span>FRESH</span></div><div class="s">Keep cold</div></div></div></span>${line('1/3 cup Fresh dill')}
    <div id="instructions" class="s"><h3>Instructions</h3><div><div class="s">Step 1</div><div class="s">Boil it.</div></div><div><div class="s">Step 2</div><div class="s">Fold in the dill &amp; serve.</div></div></div><div id="notes">Step 3</div>`);
  assert.deepEqual(card, {
    id: '1b', status: 'ok', title: 'Orzo & Dill', ingredients: ['1/2 lb (225g) Orzo pasta', 'FRESH Keep cold', '1/3 cup Fresh dill'],
    directions: ['Boil it.', 'Fold in the dill & serve.'], servings: '4 servings', original: null,
  });
});

test('a recipe saved from a site names that site where its directions would be', () => {
  const card = readCard('1c', `<h1>Brodo</h1><h3>Ingredients</h3><h4 class="s">Broth:</h4><a href="https://app.samsungfood.com/ingredients/x"><img alt="1 onion"/></a>
    <div id="instructions" class="s"><h3 class="s">Instructions</h3><div class="s"><a href="https://a.example/brodo?utm_source=whisk&amp;id=2" class="s">View on a.example</a></div></div>`);
  assert.deepEqual(card, { id: '1c', status: 'ok', title: 'Brodo', ingredients: ['Broth:', '1 onion'], directions: [], original: 'https://a.example/brodo?id=2' });
});

test('only a recipe with whole directions counts as found, and the others are listed with the reason', () => {
  const url = 'https://a.example/';
  const card = (id: string, more: object = {}): Card => ({ id, status: 'ok', title: id, ingredients: [], directions: [], original: url, ...more });
  const { counts, leftOut } = results(
    [card('found'), card('typed', { directions: ['Boil.'], original: null }), card('empty'), card('walled'), card('refused'), card('unread'), card('orphan', { original: null }), { id: 'gone', status: '404' }],
    [
      { id: 'found', url, status: 'recipe', draft: { steps: 'Simmer.' } },
      { id: 'empty', url, status: 'recipe', draft: { steps: '' } },
      { id: 'walled', url, status: 'recipe', draft: { ingredients: '1 shallot\n... and more. Sign up for full access to all ingredients and instructions.', steps: 'Slice.' } },
      { id: 'refused', url, status: 'blocked' },
    ],
  );
  assert.deepEqual(counts, {
    'directions found': 1, 'directions on Samsung Food': 1, 'original has no directions': 1, 'original cut off by a sign-up wall': 1,
    'original blocked': 1, 'original not read': 1, 'no link to an original': 1, 'card 404': 1,
  });
  assert.deepEqual(leftOut.map(({ title, why }) => [title, why]), [
    ['empty', 'original has no directions'], ['walled', 'original cut off by a sign-up wall'], ['refused', 'original blocked'],
    ['unread', 'original not read'], ['orphan', 'no link to an original'], ['', 'card 404'],
  ]);
  assert.deepEqual(leftOut[2], { title: 'refused', link: 'https://app.samsungfood.com/recipes/refused', original: url, why: 'original blocked' });
});
