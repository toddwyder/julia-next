import test from 'node:test';
import assert from 'node:assert/strict';

import { keepPracticeRecipe, readPracticeRecipes } from './practice-library.js';
import { deletePracticeRecipe } from './recipe-delete.ts';

test('deleting from a preview\'s library removes that recipe and no other', () => {
  const held = new Map<string, string>();
  const storage = { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value); } };
  keepPracticeRecipe(storage, 'soup', { title: 'Soup', ingredients: 'leeks', steps: 'Cook.' });
  keepPracticeRecipe(storage, 'cake', { title: 'Cake', ingredients: 'flour', steps: 'Bake.' });

  deletePracticeRecipe(storage, 'soup');
  deletePracticeRecipe(storage, 'soup');

  assert.deepEqual(readPracticeRecipes(storage).map(recipe => recipe.title), ['Cake']);
});
