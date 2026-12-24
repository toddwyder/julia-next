import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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

// Every page below is invented and laid out the way a different kind of site copies.
const paste = name => readFileSync(new URL(`./recipe-import-fixtures/${name}.txt`, import.meta.url), 'utf8');
const squash = text => text.replace(/[\s\u200b]+/g, '');
const unmarked = text => squash(text.replace(/[▢☐•#*]|^\s*[-–] /gm, ''));
const withoutStepNumber = text => text.replace(/^(?:step\d{1,2}[.):]?|STEP\d{1,2}|Step\d{1,2}[.):]?|\d{1,2}[.):](?!\d)|\d\ufe0f?\u20e3|\d{1,2}(?=\p{Lu}|$))/u, '');

/** Every pasted line is in a field or in leftOut, once each, and nothing else is. */
function assertAccountedFor(text, draft) {
  const outputs = [draft.title, draft.source, ...draft.ingredients.split('\n'), ...draft.steps.split('\n'), ...draft.leftOut].filter(Boolean).map(unmarked);
  const everything = unmarked(text);
  for (const output of outputs) assert.ok(everything.includes(output), `invented: ${output}`);
  const waiting = [...outputs].sort((a, b) => b.length - a.length);
  for (const line of text.split(/\r\n?|\n/)) {
    let rest = unmarked(line);
    while (rest) {
      const found = waiting.findIndex(output => rest === output || (output.length > 2 && (rest.startsWith(output) || withoutStepNumber(rest).startsWith(output))));
      if (found >= 0) {
        rest = (rest.startsWith(waiting[found]) ? rest : withoutStepNumber(rest)).slice(waiting[found].length);
        waiting.splice(found, 1);
      } else {
        // The start of a wrapped line can sit in the middle of a joined one.
        let end = rest.length;
        while (end > 0 && !outputs.some(output => output.includes(withoutStepNumber(rest.slice(0, end))))) end -= 1;
        assert.ok(end >= Math.min(5, rest.length), `lost: ${line}\nstill missing: ${rest}`);
        rest = rest.slice(end);
      }
    }
  }
}

const names = readdirSync(new URL('./recipe-import-fixtures/', import.meta.url)).filter(file => file.endsWith('.txt')).map(file => file.slice(0, -4));

for (const name of names) {
  test(`the ${name} paste gives the recipe exactly and accounts for every line`, () => {
    const text = paste(name);
    const { ingredients, steps, ...facts } = JSON.parse(readFileSync(new URL(`./recipe-import-fixtures/${name}.json`, import.meta.url), 'utf8'));
    const draft = readRecipeText(text);
    const { leftOut, ...fields } = draft;
    assert.deepEqual({ ...fields, ingredients: fields.ingredients.split('\n'), steps: fields.steps.split('\n') }, { ...facts, ingredients, steps });
    assertAccountedFor(text, draft);
    for (const same of [text.replaceAll('\n', '\r\n'), text.replaceAll(' ', '\u00a0'), text.replaceAll('\n', ' \n\t')]) assert.deepEqual(readRecipeText(same), draft);
  });
}

test('nothing is lost or invented however a paste is cut, glued, shuffled or mixed', () => {
  let seed = 7;
  const random = below => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const all = names.map(name => paste(name).split('\n'));
  for (let round = 0; round < 400; round += 1) {
    const page = all[random(all.length)];
    const other = all[random(all.length)];
    const from = random(page.length);
    const chosen = [...page.slice(from, from + 5 + random(80)), ...other.slice(random(other.length)).slice(0, random(30))];
    for (let swap = random(6); swap > 0; swap -= 1) chosen.splice(random(chosen.length), 0, ...chosen.splice(random(chosen.length), 1));
    const text = chosen.map(line => line + (random(12) ? '\n' : random(2) ? '' : '\n\n')).join('');
    assertAccountedFor(text, readRecipeText(text));
  }
});

test('200 KB of anything pasted, and a 5 MB page, are read in well under a second', () => {
  const big = (piece, size = 200_000) => piece.repeat(Math.ceil(size / piece.length));
  const timed = (name, read, limit = 900) => {
    const began = performance.now();
    const result = read();
    const took = performance.now() - began;
    assert.ok(took < limit, `${name} took ${Math.round(took)} ms`);
    return result;
  };
  for (const name of names) timed(name, () => readRecipeText(big(paste(name))));
  // Hostile repetition may be slower, never by the square of its length.
  for (const piece of [
    paste('note').replaceAll('\n', ' '), 'Ingredients\n', 'Ingredients for the pie\n', 'Ingredients for the pie\n1 cup flour\n', 'Ingredients\nMethod\n', 'Method\nPrint\n', '1 cup flour\n', '2 cups\nflour\n', 'flour ',
    'a', '1', '1.', '1 ', '-', ' ', '\u00a0', '\n', ':', '1x/', '1x////////', '/', '(', '•', '▢1 cup flour', '1. Mix.2. Bake.', 'a: ', 'Aa / ', 'Aa Bb ', 'by ', 'Prep 10 mins ', 'Prep\n', 'Prep\n10 mins\n', '10 mins ', '½', 'Ingredients: a Method: b ', '.Aa', '*', '#', 'x\u0000', 'https://a.example/', ')',
  ]) {
    timed(JSON.stringify(piece.slice(0, 30)), () => readRecipeText(big(piece)), 3000);
    timed(`word then ${JSON.stringify(piece.slice(0, 30))}`, () => readRecipeText(`Soup\nIngredients\n1 cup ${big(piece)}a\nMethod\nMix ${big(piece)}a`), 3000);
    timed('as input', () => readImportInput(big(piece)));
  }
  for (const piece of ['<!--', '<script ', '<script "', '<script type="application/ld+json">', '<script type="application/ld+json">{</script>', '<', '&', '&lt;p', '[', '{"a":', '{"@type":"Recipe","name":"a","recipeIngredient":["b"]},']) {
    for (const wrap of [html => html, html => ld(html), html => ld({ '@type': 'Recipe', name: html, recipeIngredient: [html], recipeInstructions: html })]) timed(`page of ${piece}`, () => readRecipePage(wrap(big(piece, 5_000_000 / 3)), PAGE), 3000);
  }
});
