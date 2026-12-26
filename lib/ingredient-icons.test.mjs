import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

import { fromStoredRecipe, readingAmounts } from './recipe-display.js';
import { BASKET, iconSrc, INGREDIENT_ICONS, searchIcons } from './ingredient-icons.js';
import { missingIcons, missingIconsText } from './missing-icons.js';
import { buildPrompt } from './recipe-reading/read-recipe.js';
import { parseReading } from './recipe-reading/shape.js';

const ingredient = (line, name, rest = {}) => ({ id: `i${line}`, line, quantity: null, unit: null, name, notes: null, ...rest });
const read = ingredients => parseReading(
  { version: 1, ingredients, steps: [{ line: 0, uses: [] }] },
  ingredients.map(item => item.name).join('\n'), 'Mix.',
);

test('every listed icon has a file and every icon file is listed', () => {
  const files = readdirSync(new URL('../public/icons/', import.meta.url)).filter(file => file.endsWith('.webp'));
  assert.deepEqual(files.sort(), Object.keys(INGREDIENT_ICONS).map(id => `${id}.webp`).sort());
  assert.equal(INGREDIENT_ICONS['yellow-onion'], 'Yellow onion');
});

test('an icon that is not on the list becomes null, and one never asked about stays absent', () => {
  const [known, unknown, inherited, wrongType, none, unasked, heading] = read([
    ingredient(0, 'yellow onion', { icon: 'yellow-onion' }),
    ingredient(1, 'chicken thigh', { icon: 'chicken-thighs' }),
    ingredient(2, 'thing', { icon: 'constructor' }),
    ingredient(3, 'other', { icon: 7 }),
    ingredient(4, 'sumac', { icon: null }),
    ingredient(5, 'flour'),
    ingredient(6, 'For the dough', { notes: 'heading', icon: 'all-purpose-flour' }),
  ]).ingredients;
  assert.equal(known.icon, 'yellow-onion');
  assert.deepEqual([unknown.icon, inherited.icon, wrongType.icon, none.icon], [null, null, null, null]);
  assert.equal('icon' in unasked, false);
  assert.equal('icon' in heading, false);
});

test('the prompt carries the whole icon list', () => {
  const prompt = buildPrompt({ ingredients: 'salt', steps: 'Mix.' });
  assert.ok(prompt.includes(JSON.stringify(Object.keys(INGREDIENT_ICONS))));
  // A worked example that names an icon there is no file for would teach a wrong answer.
  const taught = [...prompt.matchAll(/^- "[^"]+" is "([^"]+)"/gm)].map(match => match[1]);
  assert.deepEqual(taught, ['yellow-onion', 'tomatoes', 'fresh-basil', 'green-bell-pepper', 'unsalted-butter', 'all-purpose-flour', 'brown-sugar', 'kosher-salt']);
  assert.ok(taught.every(id => Object.hasOwn(INGREDIENT_ICONS, id)));
});

test('a row shows its own icon, and the basket when it has none or never had one', () => {
  const reading = read([ingredient(0, 'yellow onion', { icon: 'yellow-onion' }), ingredient(1, 'sumac', { icon: null }), ingredient(2, 'flour')]);
  assert.deepEqual(readingAmounts(reading).ingredients.map(row => iconSrc(row.icon)), ['/icons/yellow-onion.webp', BASKET, BASKET]);
  assert.equal(iconSrc('../secret'), BASKET);
});

test('the to-do list counts only asked-and-missing ingredients, folding plurals, most often first', () => {
  const recipe = (...names) => fromStoredRecipe({
    id: 'r', title: 'R', ingredients: names.map(([name]) => name).join('\n'), steps: 'Mix.',
    reading: { version: 1, ingredients: names.map(([name, rest], line) => ingredient(line, name, rest)), steps: [{ line: 0, uses: [] }] },
  });
  const missing = { icon: null };
  const list = missingIcons([
    recipe(['Sumac', missing], ['cookie', missing], ['tomatillo', missing], ['flour'], ['butter', { icon: 'unsalted-butter' }]),
    recipe(['tomatillos', missing], ['cookies', missing], ['For the top', { notes: 'heading' }]),
    recipe(['tomatillo', missing], ['radish', missing], ['radishes', missing]),
    { content: {} },
  ]);
  assert.deepEqual(list, [{ name: 'tomatillo', count: 3 }, { name: 'cookie', count: 2 }, { name: 'radish', count: 2 }, { name: 'sumac', count: 1 }]);
  assert.equal(missingIconsText(list.slice(0, 2)), 'tomatillo — 3\ncookie — 2');
});

test('a part of a food is listed apart from another part and from the whole', () => {
  const lines = [['lemon', 'juice of'], ['lemon', 'Zest of, finely grated'], ['lemons', 'juice of'], ['lemon', 'large'], ['lemon', null]];
  const reading = read(lines.map(([name, notes], line) => ingredient(line, name, { notes, icon: null })));
  const list = missingIcons([{ content: { reading } }]);
  assert.equal(missingIconsText(list), 'lemon — 2\nlemon (juice of) — 2\nlemon (zest of) — 1');
});

test('icons are found by any words of their display name, and no words finds them all', () => {
  assert.equal(searchIcons('').length, Object.keys(INGREDIENT_ICONS).length);
  assert.deepEqual(searchIcons(' FLOUR almond '), [['almond-flour', 'Almond flour']]);
  assert.deepEqual(searchIcons('zzzz'), []);
});
