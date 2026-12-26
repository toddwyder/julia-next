import assert from 'node:assert/strict';
import test from 'node:test';
import { cookableSteps, decodeRecipeText, decodeDemoRecipe, fromStoredRecipe, formatAmount, projectAmounts, queryLibrary, validateDemoRecipes, yieldLabel } from './recipe-display.js';
import { demoRecipes } from './recipe-demo-data.js';
import { recipePreviewEnabled } from './recipe-preview-mode.js';

const recipes = demoRecipes.map(decodeDemoRecipe);
const crackers = recipes.find(r => r.id === 'demo-crackers');

test('all authored fixtures have valid quantities, key ingredients and complete portion shares', () => {
  assert.equal(validateDemoRecipes(demoRecipes).length, 14);
  const broken = structuredClone(demoRecipes);
  broken[0].content.steps[0].portions[0].share = 0.5;
  assert.throws(() => validateDemoRecipes(broken), /Portions must use the total/);
  broken[0].content.steps[0].portions[0].ingredientId = 'absent';
  assert.throws(() => validateDemoRecipes(broken), /Invalid portion/);
});

test('base and double servings scale full ingredients and split portions from the same base', () => {
  const base = projectAmounts(crackers.content, { servings: 4, units: 'us' });
  assert.equal(base.ingredients[0].amount, '2 cups');
  assert.equal(base.steps[0].ingredients[0].amount, '2 cups');
  assert.equal(base.ingredients.find(i => i.ingredientId === 'oil').amount, '3 tbsp');
  assert.equal(base.steps[0].ingredients.find(i => i.ingredientId === 'oil').amount, '2 tbsp');
  assert.equal(base.steps[3].ingredients[0].amount, '1 tbsp');
  const doubled = projectAmounts(crackers.content, { servings: 8, units: 'us' });
  assert.equal(doubled.ingredients[0].amount, '4 cups');
  assert.equal(doubled.steps[0].ingredients[0].amount, '4 cups');
  const metric = projectAmounts(crackers.content, { servings: 8, units: 'metric' });
  assert.equal(metric.ingredients[0].amount, '500 g');
  assert.equal(metric.steps[0].ingredients[0].amount, '500 g');
  assert.equal(metric.steps[0].ingredients.find(i => i.ingredientId === 'oil').amount, '60 ml');
  assert.equal(metric.steps[3].ingredients[0].amount, '30 ml');
  assert.deepEqual(metric.steps[2].ingredients, []);
  assert.equal(projectAmounts(crackers.content, { servings: 4, units: 'metric' }).ingredients[0].amount, '250 g');
  assert.equal(crackers.content.ingredients[0].amount.us.value, 2);
});

test('quantities support one and more than 75 servings, fractions and small nonzero amounts', () => {
  assert.equal(projectAmounts(crackers.content, { servings: 1, units: 'us' }).ingredients[0].amount, '½ cup');
  assert.equal(projectAmounts(crackers.content, { servings: 80, units: 'metric' }).ingredients[0].amount, '5,000 g');
  assert.equal(projectAmounts(crackers.content, { servings: 4, units: 'us' }).ingredients[6].amount, '⅔ cup');
  assert.notEqual(formatAmount({ us: { value: 0.00001, unit: 'tsp' } }, 'us'), '0 tsp');
});

test('entities decode once as inert text and preserve original whitespace', () => {
  assert.equal(decodeRecipeText('  it&#8217;s &amp; caf&eacute; &#x2014;\n\t&lt;script&gt;  '), '  it’s & café —\n\t<script>  ');
  assert.equal(decodeRecipeText('&amp;#8217;'), '&#8217;');
  assert.equal(decodeRecipeText('&unknown;'), '&unknown;');
  const raw = { id: 'plain', title: "  Grandmère's title  ", ingredients: '  2 tbsp butter\n\n\twater  \n', steps: '  Stir.\n\n\tRest.\n' };
  const display = fromStoredRecipe(raw);
  assert.equal(display.title, raw.title);
  assert.equal(display.content.ingredients, raw.ingredients);
  assert.equal(display.content.steps, raw.steps);
  assert.equal(display.content.kind, 'written');
  assert.equal(display.totalMinutes, null);
  assert.equal(display.nutrition, null);
  assert.deepEqual(display.keyIngredients, []);
});

test('library groups alphabetically and searches decoded names, ingredients and sources each time', () => {
  const all = queryLibrary(recipes);
  assert.deepEqual(all.map(g => g.letter), ['B', 'C', 'D', 'F', 'H', 'L', 'R', 'S']);
  assert.equal(queryLibrary(recipes, { text: 'Cucumber Crunch' })[0].recipes[0].id, 'demo-cucumber');
  assert.equal(queryLibrary(recipes, { text: 'tahini' })[0].recipes[0].id, 'demo-brussels');
  assert.equal(queryLibrary(recipes, { text: 'demonstration kitchen' }).flatMap(g => g.recipes).length, 14);
  const accented = fromStoredRecipe({ id: 'accent', title: 'Caf&eacute; &amp; citron', ingredients: 'citron', steps: '' });
  assert.equal(queryLibrary([accented], { text: 'cafe &amp;' })[0].recipes[0].id, 'accent');
  assert.equal(queryLibrary(recipes, { text: 'nothingmatches' }).length, 0);
  const partialCounts = ['c', 'cu', 'cuc'].map(text => queryLibrary(recipes, { text }).flatMap(g => g.recipes).length);
  assert.ok(partialCounts[0] > partialCounts[1]);
  assert.equal(partialCounts[2], 1);
});

test('an imported recipe shows its facts, is found by its site, and counts for under 30', () => {
  const stored = { id: 'stew', title: 'Lantern Bean Stew', ingredients: '2 cups beans', steps: 'Simmer.' };
  const stew = fromStoredRecipe({ ...stored, yield: '4 servings', totalMinutes: 25, source: 'https://www.kitchen.example/stew' });
  assert.deepEqual(stew.source, { label: 'kitchen.example', url: 'https://www.kitchen.example/stew' });
  assert.equal(queryLibrary([stew], { text: 'Kitchen.example', under30: true }).length, 1);
  assert.equal(yieldLabel(stew.content), 'Serves 4');
  const bare = fromStoredRecipe(stored);
  assert.deepEqual([bare.source, bare.totalMinutes, yieldLabel(bare.content)], [null, null, null]);
  assert.equal(fromStoredRecipe({ ...stored, source: 'javascript:alert(1)' }).source, null);
});

test('a stated yield keeps its words behind Serves or Makes', () => {
  const shown = made => yieldLabel({ kind: 'written', yield: made });
  assert.deepEqual(['4', '4 to 6 servings', '4-6 people', 'about 8 servings', '24 cookies', 'one 9-inch pie', 'Serves 4', 'Makes 2 loaves'].map(shown),
    ['Serves 4', 'Serves 4 to 6', 'Serves 4-6', 'Serves about 8', 'Makes 24 cookies', 'Makes one 9-inch pie', 'Serves 4', 'Makes 2 loaves']);
});

test('under 30 excludes unknown times and exactly 30, and enabled letters follow the filter', () => {
  const known = recipes.find(r => r.id === 'demo-cucumber');
  const unknown = fromStoredRecipe({ id: 'unknown', title: 'Unknown', ingredients: '', steps: '' });
  assert.deepEqual(queryLibrary([unknown, { ...known, id: 'thirty', totalMinutes: 30 }, known], { under30: true }).map(g => g.letter), ['C']);
  assert.equal(queryLibrary([unknown, { ...known, totalMinutes: 30 }], { under30: true }).length, 0);
});

test('only a server preview or explicit local flag enables demo and production always refuses it', () => {
  assert.equal(recipePreviewEnabled({}), false);
  assert.equal(recipePreviewEnabled({ VERCEL: '1' }), false);
  assert.equal(recipePreviewEnabled({ JULIA_PREVIEW_DEMO: '1' }), true);
  assert.equal(recipePreviewEnabled({ VERCEL_ENV: 'preview', VERCEL: '1' }), true);
  assert.equal(recipePreviewEnabled({ VERCEL_ENV: 'production', JULIA_PREVIEW_DEMO: '1' }), false);
  assert.equal(recipePreviewEnabled({ VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'production', JULIA_PREVIEW_DEMO: '1' }), false);
  assert.equal(recipePreviewEnabled({ NEXT_PUBLIC_JULIA_PREVIEW_DEMO: '1' }), false);
});


test('written Cook mode skips blank lines but never rewrites their neighboring instructions', () => {
  const content = { kind: 'written', ingredients: '1 lemon\n2 tbsp oil', steps: '\n  First.\n\n\t  \n\tSecond & last.\n' };
  const untouched = structuredClone(content);
  assert.deepEqual(cookableSteps(content), [{ id: 'written-1', instruction: '  First.' }, { id: 'written-4', instruction: '\tSecond & last.' }]);
  assert.deepEqual(content, untouched);
  assert.deepEqual(cookableSteps({ ...content, steps: '\n \t\n' }), []);
  assert.equal(cookableSteps(crackers.content), crackers.content.steps);
  const written = recipes.find(r => r.id === 'demo-written-chickpeas');
  assert.equal(written.nutrition, null);
  assert.equal(written.totalMinutes, null);
  assert.equal(cookableSteps(written.content).length, 3);
});

const shownAs = (value, unit, multiplier) => formatAmount({ us: { value, unit } }, 'us', multiplier);

test('a unit is singular or plural by the number as it is shown', () => {
  for (const [value, unit, multiplier, shown] of [
    [1.5, 'cup', 0.6667, '1 cup'], [3, 'cup', 0.3333, '1 cup'], [1.5, 'cup', 1, '1½ cups'], [2, 'cup', 1, '2 cups'],
    [0.5, 'cup', 1, '½ cup'], [1, 'cup', 1, '1 cup'], [1, 'cups', 1, '1 cup'], [2, 'cups', 1, '2 cups'],
    [2, 'rib', 1, '2 ribs'], [2, 'stalk', 1, '2 stalks'], [2, 'head', 1, '2 heads'], [2, 'pinch', 1, '2 pinches'],
  ]) assert.equal(shownAs(value, unit, multiplier), shown, `${value} ${unit} x ${multiplier}`);
  assert.equal(formatAmount({ metric: { value: 1.00002, unit: 'cup' } }, 'metric'), '1 cup');
});

test('a unit named after something every object has is shown as its own plain text', () => {
  for (const unit of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(shownAs(2, unit), `2 ${unit}`);
    assert.equal(shownAs(1, unit), `1 ${unit}`);
  }
});
