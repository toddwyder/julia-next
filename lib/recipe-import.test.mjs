import assert from 'node:assert/strict';
import test from 'node:test';
import { readImportInput, readRecipePage, readRecipeText, sameSource } from './recipe-import.js';

const PAGE = 'https://kitchen.example/recipes/barley-soup';
const lines = (...items) => items.join('\n');
const ld = (data, open = '<script type="application/ld+json">') => `${open}${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
const recipe = extra => ({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Barley Soup', recipeIngredient: ['1 cup barley', '6 cups stock'], recipeInstructions: ['Rinse the barley.', 'Simmer in the stock.'], ...extra });
const draftOf = html => {
  const read = readRecipePage(html, PAGE);
  assert.equal(read.kind, 'recipe');
  return read.draft;
};

test('an address, alone or inside a share sentence, is a link', () => {
  const link = url => ({ kind: 'link', url });
  assert.deepEqual(readImportInput('  https://kitchen.example/soup?id=3 \n'), link('https://kitchen.example/soup?id=3'));
  assert.deepEqual(readImportInput('kitchen.example/soup'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('www.kitchen.example'), link('https://www.kitchen.example/'));
  assert.deepEqual(readImportInput('HTTP://127.0.0.1:4100/soup'), link('http://127.0.0.1:4100/soup'));
  assert.deepEqual(readImportInput('Try this barley soup! (https://kitchen.example/soup_(thick)).'), link('https://kitchen.example/soup_(thick)'));
  assert.deepEqual(readImportInput('[Soup](https://kitchen.example/soup)'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('Barley soup www.kitchen.example/soup, so good'), link('https://www.kitchen.example/soup'));
});

test('nothing is empty; words, several lines, several addresses and other schemes are text', () => {
  for (const nothing of ['', ' \n\t ', '\u200b', null, undefined]) assert.deepEqual(readImportInput(nothing), { kind: 'empty' });
  for (const text of [
    'barley soup', 'Mix the flour.Then bake/rest', 'cook@kitchen.example', '2.5 cups', 'ftp://kitchen.example/soup', 'javascript:alert(1)',
    'Soup\nhttps://kitchen.example/soup', 'https://a.example/x or https://b.example/y',
    `https://kitchen.example/soup ${'then stir it well '.repeat(30)}`.trim(),
  ]) assert.deepEqual(readImportInput(text), { kind: 'text', text });
});

test('the same page is recognised through scheme, www, case, fragment, slash and tracking, and nothing else', () => {
  const same = 'https://kitchen.example/soup?id=3&size=big';
  for (const other of ['http://www.Kitchen.Example/soup/?size=big&id=3#method', 'kitchen.example/soup?utm_source=mail&id=3&fbclid=9&size=big&gclid=1', `${same}&UTM_Campaign=x`]) assert.equal(sameSource(same, other), true, other);
  for (const other of ['https://kitchen.example/soup?id=4&size=big', 'https://kitchen.example/soup', 'https://kitchen.example/Soup?id=3&size=big', 'https://kitchen.example:8443/soup?id=3&size=big', 'https://other.example/soup?id=3&size=big', '', null]) assert.equal(sameSource(same, other), false, String(other));
  assert.equal(sameSource('', ''), false);
  assert.equal(sameSource('https://kitchen.example', 'https://www.kitchen.example/?utm_medium=x'), true);
});

test('a page recipe is read exactly, with entities and tags resolved', () => {
  assert.deepEqual(draftOf(ld(recipe({
    name: 'Nan&#8217;s  Barley &amp;amp; Bean Soup',
    recipeIngredient: ['1&frac12; cups&nbsp;<b>barley</b>', '▢ 6 cups stock', '1 egg', '1 egg', '  '],
    recipeInstructions: '<ol><li>Rinse the\n barley.</li><li>Simmer at &lt;200&deg;F.</li></ol>',
    recipeYield: ['4', '4 bowls'], totalTime: 'PT1H30M',
  }))), {
    title: 'Nan’s Barley & Bean Soup', ingredients: lines('1½ cups barley', '6 cups stock', '1 egg', '1 egg'),
    steps: lines('Rinse the barley.', 'Simmer at <200°F.'), yield: '4 bowls', totalMinutes: 90, source: PAGE, leftOut: [],
  });
});

test('script tags are found however they are written, and a broken block does not hide a good one', () => {
  const good = JSON.stringify(recipe());
  for (const html of [
    ld(good, "<SCRIPT data-x='a>b' id=one TYPE='application/ld+json' >"),
    ld(good, '<script type=application/ld+json>'),
    ld(good, '<script type="application/ld&#43;json" class="x">'),
    `${ld('{"@type":"Recipe", "name": oops')}${ld(good)}`,
    `<!-- ${ld(recipe({ name: 'Old Soup', recipeYield: '9', totalTime: 'PT9M' }))} -->${ld(good)}`,
    ld(`<!--\n${good}\n-->`), ld(`//<![CDATA[\n${good}\n//]]>`),
    ld(good.replace('Rinse the barley.', 'Rinse\n\tthe barley.')),
    ld(good.replace('"6 cups stock"]', '"6 cups stock",]')),
  ]) assert.equal(draftOf(html).steps, lines('Rinse the barley.', 'Simmer in the stock.'), html.slice(0, 80));
  for (const html of ['', '<p>Soup</p>', ld({ '@type': 'Article', name: 'Soup' }), ld(recipe({ recipeIngredient: [], recipeInstructions: ' ' })), `<script>${good}</script>`, null]) assert.deepEqual(readRecipePage(html, PAGE), { kind: 'none' });
});

test('the main recipe is found inside graphs and lists: page address, then completeness, then order', () => {
  const other = name => recipe({ name, recipeYield: '2', totalTime: 'PT5M' });
  const title = data => draftOf(ld(data)).title;
  assert.equal(title({ '@graph': [{ '@type': 'WebPage' }, other('Side'), recipe({ '@type': ['Thing', 'https://schema.org/Recipe'], mainEntityOfPage: { '@id': `${PAGE}/#page` } })] }), 'Barley Soup');
  assert.equal(title({ '@type': 'WebPage', mainEntity: recipe() }), 'Barley Soup');
  assert.equal(title({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: recipe() }, { '@type': 'ListItem', item: other('Fuller') }] }), 'Fuller');
  assert.equal(title([recipe({ name: 'First' }), recipe({ name: 'Second' })]), 'First');
  assert.equal(title([other('Side'), recipe({ url: '/recipes/barley-soup?utm_source=x' })]), 'Barley Soup');
});

test('instructions keep every word in order: sections, step names, nested directions', () => {
  const steps = recipeInstructions => draftOf(ld(recipe({ recipeInstructions }))).steps;
  assert.equal(steps([
    { '@type': 'HowToSection', name: 'For the sauce', itemListElement: [{ '@type': 'HowToStep', name: 'Warm the oil...', text: 'Warm the oil gently.' }, { '@type': 'HowToStep', name: 'Finish', text: 'Add the lemon.' }] },
    { '@type': 'HowToSection', name: 'To serve:', itemListElement: { '@type': 'HowToStep', name: 'Step 1', itemListElement: [{ '@type': 'HowToDirection', text: 'Slice.' }, { '@type': 'HowToTip', text: 'Use a sharp knife.' }] } },
    'Eat.',
  ]), lines('For the sauce:', 'Warm the oil gently.', 'Finish: Add the lemon.', 'To serve:', 'Slice.', 'Use a sharp knife.', 'Eat.'));
  assert.equal(steps('1. Rinse the barley.\n2. Add 2 cups stock.\n\n3. Simmer.'), lines('Rinse the barley.', 'Add 2 cups stock.', 'Simmer.'));
  assert.equal(steps(['Rinse the barley.', '2 cups stock go in.']), lines('Rinse the barley.', '2 cups stock go in.'));
  assert.equal(steps({ '@type': 'ItemList', itemListElement: [{ '@type': 'HowToStep', name: 'Rinse the barley.' }] }), 'Rinse the barley.');
});

test('yield and time are what the page states, or blank', () => {
  const minutes = facts => draftOf(ld(recipe(facts))).totalMinutes;
  assert.equal(minutes({ totalTime: 'P1DT2H' }), 1560);
  assert.equal(minutes({ totalTime: 'P0Y0M0DT0H35M0.000S' }), 35);
  assert.equal(minutes({ totalTime: 'PT0M', prepTime: 'PT10M', cookTime: 'PT1H' }), 70);
  for (const facts of [{}, { totalTime: 'soon' }, { totalTime: 'PT' }, { totalTime: 'P' }, { totalTime: '45' }, { prepTime: 'PT10M' }, { totalTime: 'PT999999H' }, { totalTime: null }]) assert.equal(minutes(facts), null, JSON.stringify(facts));
  const serves = recipeYield => draftOf(ld(recipe({ recipeYield }))).yield;
  assert.equal(serves(4), '4');
  assert.equal(serves('Makes one 9-inch loaf'), 'Makes one 9-inch loaf');
  assert.equal(serves({ '@type': 'QuantitativeValue', value: 6, unitText: 'bowls' }), '6 bowls');
  for (const none of [0, '', null, []]) assert.equal(serves(none), '');
  assert.deepEqual(draftOf(ld(recipe({ recipeYield: `4 ${'very '.repeat(60)}large` }))).leftOut, [`4 ${'very '.repeat(60)}large`]);
});

test('a plain typed recipe with headings', () => {
  assert.deepEqual(readRecipeText('Pea Fritters\r\nServes 4\r\nTotal time: 1 hr 5 mins\r\n\r\nINGREDIENTS:\r\n- 2 cups peas\r\n•\t1/2 cup flour\r\n2 1/2 tbsp oil\r\nsalt\r\n\r\n## Method\r\n1. Mash the peas.\r\n2) Mix in the flour.\r\n3. 2 cups at a time, fry.\r\n'), {
    title: 'Pea Fritters', ingredients: lines('2 cups peas', '1/2 cup flour', '2 1/2 tbsp oil', 'salt'),
    steps: lines('Mash the peas.', 'Mix in the flour.', '2 cups at a time, fry.'), yield: '4', totalMinutes: 65, source: '',
    leftOut: ['Serves 4', 'Total time: 1 hr 5 mins', 'INGREDIENTS:', '## Method'],
  });
});

test('no headings: the run of quantities is the ingredients and the cooking after it is the method', () => {
  assert.deepEqual(readRecipeText('3 Bean Salad\n1 can kidney beans\n1 can chickpeas\nsalt\n200g green beans\n\nDrain the beans.\nToss with salt.'), {
    title: '3 Bean Salad', ingredients: lines('1 can kidney beans', '1 can chickpeas', 'salt', '200g green beans'), steps: lines('Drain the beans.', 'Toss with salt.'), yield: '', totalMinutes: null, source: '', leftOut: [],
  });
});

test('text that is not a recipe is all left out, unchanged', () => {
  const text = 'Thanks for having us on Sunday, it was lovely to see everyone again and catch up.\nSee you soon.';
  assert.deepEqual(readRecipeText(text), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: text.split('\n') });
  assert.deepEqual(readRecipeText(''), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: [] });
});
